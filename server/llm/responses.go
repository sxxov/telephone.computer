package llm

import (
	"context"
	"encoding/json"
	"regexp"
	"slices"
)

// A structured call through the Responses API, ported from v1's server/common/llm/structured.ts and openai.ts: the
// task's prompt as the developer message, the input as the user message, and a strict JSON schema for the answer. Only
// generate_suggestion offers a tool, search_memories (search.go); the device context tools v1 offered are gone (RFC
// §7.5).

type (
	responsesRequest struct {
		Model           string       `json:"model"`
		Store           bool         `json:"store"`
		Background      bool         `json:"background"`
		Reasoning       reasoning    `json:"reasoning"`
		MaxOutputTokens int          `json:"max_output_tokens"`
		Input           []any        `json:"input"`
		Text            textConfig   `json:"text"`
		Tools           []searchTool `json:"tools,omitempty"`
		ToolChoice      string       `json:"tool_choice,omitempty"`
	}
	reasoning struct {
		Effort string `json:"effort"`
	}
	responsesMessage struct {
		Role    string `json:"role"`
		Content any    `json:"content"`
	}
	textConfig struct {
		Format format `json:"format"`
	}
	format struct {
		Type   string       `json:"type"`
		Name   string       `json:"name"`
		Strict bool         `json:"strict"`
		Schema schemaObject `json:"schema"`
	}
)

// askStructuredResponse asks task's model with the instructions and the user content, and hands the answer's text to
// parse, which keeps the typed output and says whether the answer was usable. Every call's usage goes to the ledger,
// whatever its outcome.
func (g *Gateway) askStructuredResponse(ctx context.Context, call Call, task Task, instructions string, user any,
	parse func([]byte) bool,
) error {
	return g.askResponse(ctx, call, task, instructions, user, nil, SearchNone,
		func(output []json.RawMessage) error {
			text, err := readResponsesText(output)
			if err == nil && !parse(text) {
				err = buildFailure(InvalidOutput, true, "schema")
			}
			return err
		})
}

// askResponse asks task's model with the instructions, the user content and the input items after it, offering
// search_memories as offer says, and hands the answer's output items to read, which keeps what it decodes and says why
// the answer was unusable. Every call's usage goes to the ledger, whatever its outcome.
func (g *Gateway) askResponse(ctx context.Context, call Call, task Task, instructions string, user any, more []any,
	offer SearchOffer, read func([]json.RawMessage) error,
) error {
	config := findStructuredTask(task)
	input := slices.Concat([]any{responsesMessage{Role: "developer", Content: instructions},
		responsesMessage{Role: "user", Content: user}}, more)
	request := responsesRequest{
		Model: config.model, Store: false, Background: false, Reasoning: reasoning{Effort: config.effort},
		MaxOutputTokens: config.maxOutputTokens,
		Input:           input,
		Text:            textConfig{Format: format{Type: "json_schema", Name: config.schemaName, Strict: true, Schema: config.schema}},
	}
	switch offer {
	case SearchOffered:
		request.Tools, request.ToolChoice = buildSearchTools(), "auto"
	case SearchRequired:
		request.Tools, request.ToolChoice = buildSearchTools(), "required"
	case SearchSpent:
		request.Tools, request.ToolChoice = buildSearchTools(), "none"
	case SearchNone:
	}
	body, err := encode(request)
	if err != nil {
		return err
	}
	cost := reserveCost(config.model, int64(len(body)), int64(config.maxOutputTokens))
	answer, spent, err := g.dispatch(ctx, dispatchExchange{
		call: call, path: "responses", body: body, contentType: "application/json", timeout: config.timeout,
		reserved: cost, answerMax: dispatchAnswerMax,
	})
	if err == nil {
		var output []json.RawMessage
		output, spent, err = readResponsesAnswer(answer, config.model, cost)
		if err == nil {
			err = read(output)
		}
	}
	g.recordUsage(ctx, call, task, config.model, ReadFailureKind(err), spent)
	return err
}

type (
	responsesAnswer struct {
		Object            string            `json:"object"`
		Status            string            `json:"status"`
		Model             string            `json:"model"`
		Output            []json.RawMessage `json:"output"`
		Usage             json.RawMessage   `json:"usage"`
		IncompleteDetails *struct {
			Reason string `json:"reason"`
		} `json:"incomplete_details"`
	}
	outputItem struct {
		Type    string            `json:"type"`
		Role    string            `json:"role"`
		Status  string            `json:"status"`
		Content []json.RawMessage `json:"content"`
	}
	outputContent struct {
		Type    string  `json:"type"`
		Text    *string `json:"text"`
		Refusal *string `json:"refusal"`
	}
	responsesUsage struct {
		InputTokens        *int64 `json:"input_tokens"`
		OutputTokens       *int64 `json:"output_tokens"`
		TotalTokens        *int64 `json:"total_tokens"`
		InputTokensDetails struct {
			CachedTokens     int64 `json:"cached_tokens"`
			CacheWriteTokens int64 `json:"cache_write_tokens"`
		} `json:"input_tokens_details"`
		OutputTokensDetails struct {
			ReasoningTokens int64 `json:"reasoning_tokens"`
		} `json:"output_tokens_details"`
	}
)

// readResponsesAnswer returns a completed answer's output items, and its usage, or the reserved cost when the usage is
// missing or inconsistent.
func readResponsesAnswer(body []byte, model string, cost int64) ([]json.RawMessage, costUsage, error) {
	var answer responsesAnswer
	if json.Unmarshal(body, &answer) != nil || answer.Object != "response" || answer.Output == nil ||
		!isResponseModel(model, answer.Model) {
		return nil, reserveUnknownCost(cost), buildFailure(InvalidOutput, true, "envelope")
	}
	spent := measureResponseUsage(model, answer.Usage, cost)
	switch {
	case answer.Status == "incomplete" && answer.IncompleteDetails != nil &&
		answer.IncompleteDetails.Reason == "content_filter":
		return nil, spent, buildFailure(Refused, false, "content_filter")
	case answer.Status == "incomplete":
		return nil, spent, buildFailure(InvalidOutput, false, "incomplete")
	case answer.Status != "completed":
		return nil, spent, buildFailure(InvalidOutput, true, "status")
	}
	return answer.Output, spent, nil
}

// readResponsesText returns the one assistant message's text among the output's items; reasoning items are skipped.
func readResponsesText(output []json.RawMessage) ([]byte, error) {
	var text *string
	for _, raw := range output {
		var item outputItem
		if json.Unmarshal(raw, &item) != nil {
			return nil, buildFailure(InvalidOutput, true, "output_item")
		}
		switch {
		case item.Type == "reasoning":
			continue
		case item.Type == "function_call":
			return nil, buildFailure(InvalidOutput, true, "tool_call")
		case item.Type != "message" || item.Role != "assistant" || item.Status != "completed" ||
			len(item.Content) != 1 || text != nil:
			return nil, buildFailure(InvalidOutput, true, "output_item")
		}
		var content outputContent
		if json.Unmarshal(item.Content[0], &content) != nil {
			return nil, buildFailure(InvalidOutput, true, "output_content")
		}
		switch {
		case content.Type == "refusal" && content.Refusal != nil:
			return nil, buildFailure(Refused, false, "refusal")
		case content.Type != "output_text" || content.Text == nil:
			return nil, buildFailure(InvalidOutput, true, "output_content")
		}
		text = content.Text
	}
	if text == nil {
		return nil, buildFailure(InvalidOutput, true, "no_message")
	}
	return []byte(*text), nil
}

// measureResponseUsage prices a Responses answer's usage; counts that are missing, negative or that do not add up leave
// the usage unknown.
func measureResponseUsage(model string, raw json.RawMessage, cost int64) costUsage {
	var u responsesUsage
	if json.Unmarshal(raw, &u) != nil || u.InputTokens == nil || u.OutputTokens == nil || u.TotalTokens == nil {
		return reserveUnknownCost(cost)
	}
	in, out := *u.InputTokens, *u.OutputTokens
	cached, written := u.InputTokensDetails.CachedTokens, u.InputTokensDetails.CacheWriteTokens
	thought := u.OutputTokensDetails.ReasoningTokens
	if in < 0 || out < 0 || cached < 0 || written < 0 || thought < 0 || in+out != *u.TotalTokens ||
		cached+written > in || thought > out {
		return reserveUnknownCost(cost)
	}
	return countTokenCost(model, costUsage{input: in, cached: cached, cacheWrite: written, output: out, reasoning: thought})
}

// The provider may answer with a dated snapshot of the model asked for.
var datedSnapshotSuffix = regexp.MustCompile(`^-\d{4}-\d{2}-\d{2}$`)

// isResponseModel says the answering model is the one asked for, or a dated snapshot of it.
func isResponseModel(requested, answered string) bool {
	return answered == requested ||
		len(answered) > len(requested) && answered[:len(requested)] == requested &&
			datedSnapshotSuffix.MatchString(answered[len(requested):])
}
