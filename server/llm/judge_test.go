package llm_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"testing"

	"telephone.computer/server/llm"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
)

const judgeInstructions = "Grade the reply options."

// decodeJudgeRequest returns what the judge's request asks: its body with the user content decoded from its string.
func decodeJudgeRequest(body []byte) (map[string]any, error) {
	var request map[string]any
	if err := json.Unmarshal(body, &request); err != nil {
		return nil, err
	}
	input, ok := request["input"].([]any)
	if !ok || len(input) != 2 {
		return nil, errors.New("the input is not a developer and a user message")
	}
	user, ok := input[1].(map[string]any)
	content, isText := user["content"].(string)
	if !ok || !isText {
		return nil, errors.New("the user message's content is not text")
	}
	var decoded any
	if err := json.Unmarshal([]byte(content), &decoded); err != nil {
		return nil, err
	}
	user["content"] = decoded
	return request, nil
}

// The judge's request is v1's judge_suggestions: the instructions the evals hold as the developer message, the
// generation's input with the case's notes and the options as the user message, and v1's suggestion_scores_v1 schema.
func TestJudgeReplyOptionsSendsV1sRequest(t *testing.T) {
	t.Parallel()
	var want map[string]any
	err := json.Unmarshal([]byte(`{"model":"gpt-6-luna","store":false,"background":false,"reasoning":{"effort":"low"},
		"max_output_tokens":2048,"input":[{"role":"developer","content":"Grade the reply options."},{"role":"user",
		"content":{"replyLanguage":"the language of the target message",
		"target":"What time is dinner at <b>Rasa</b> & 明天见 \"tomorrow\"?",
		"recentMessages":["<message sender=\"Aisha\" time=\"2026-10-03T09:30:00.000Z\">Dinner at &lt;Rasa&gt; &amp; co</message>"],
		"observedReplies":["Not sure"],
		"memories":["<memory speaker=\"a participant in another chat\" time=\"2026-10-02T01:00:00.000Z\">Dinner at Rasa is at 19:00 &amp; &lt;b&gt;on time&lt;/b&gt;.</memory>"],
		"notes":"Good options say 19:00.","options":["19:00.","19:00, at Rasa."]}}],
		"text":{"format":{"type":"json_schema","name":"suggestion_scores_v1","strict":true,"schema":{"type":"object",
		"properties":{"scores":{"type":"array","minItems":1,"maxItems":3,"items":{"type":"integer","minimum":1,"maximum":5}},
		"distinctness":{"type":"integer","minimum":1,"maximum":5}},"required":["scores","distinctness"],
		"additionalProperties":false}}}}`), &want)
	if err != nil {
		t.Fatal(err)
	}
	check := func(_ http.Header, body []byte) error {
		got, err := decodeJudgeRequest(body)
		if err != nil {
			return err
		}
		if !reflect.DeepEqual(got, want) {
			return fmt.Errorf("request %v; want %v", got, want)
		}
		return nil
	}
	var l ledger
	stubbed := stub.New(t, stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, check,
		stub.AnswerOpenAI(t, "gpt-6-luna", `{"scores":[5,3],"distinctness":4}`)))
	scores, err := llm.New(stubbed, apiKey, l.record).JudgeReplyOptions(t.Context(), call, judgeInstructions,
		replyOptionsInput, "Good options say 19:00.", []llm.ReplyOption{{Text: sensitive.NewText("19:00.")}, {Text: sensitive.NewText("19:00, at Rasa.")}})
	if err != nil || fmt.Sprint(scores) != fmt.Sprint(llm.JudgeScores{Options: []int{5, 3}, Distinctness: 4}) {
		t.Errorf("JudgeReplyOptions = %+v, %v; want [5 3] and 4", scores, err)
	}
	if len(l.records) != 1 || l.records[0].Task != llm.JudgeSuggestions || !l.records[0].Known {
		t.Errorf("usage %+v, want one known record of judge_suggestions", l.records)
	}
}

// A score off the 1 to 5 scale, a fraction, more scores than the options judged or than a set holds, none, or a
// missing distinctness make the answer unusable.
func TestJudgeReplyOptionsRefusesScoresOffTheScale(t *testing.T) {
	t.Parallel()
	for name, text := range map[string]string{
		"a zero":                       `{"scores":[0,3],"distinctness":4}`,
		"a six":                        `{"scores":[5,3],"distinctness":6}`,
		"a fraction":                   `{"scores":[4.5,3],"distinctness":4}`,
		"three scores for two options": `{"scores":[5,4,3],"distinctness":4}`,
		"four scores":                  `{"scores":[5,5,5,5],"distinctness":4}`,
		"no score":                     `{"scores":[],"distinctness":4}`,
		"no distinctness":              `{"scores":[5,3]}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			stubbed := stub.New(t, stub.Expect(http.MethodPost, stub.OpenAIResponsesURL,
				func(http.Header, []byte) error { return nil }, stub.AnswerOpenAI(t, "gpt-6-luna", text)))
			scores, err := llm.New(stubbed, apiKey, (&ledger{}).record).JudgeReplyOptions(t.Context(), call,
				judgeInstructions, replyOptionsInput, "notes", []llm.ReplyOption{{Text: sensitive.NewText("a")}, {Text: sensitive.NewText("b")}})
			var f *llm.Failure
			if !errors.As(err, &f) || f.Kind != llm.InvalidOutput {
				t.Errorf("JudgeReplyOptions = %+v, %v; want an invalid_output failure", scores, err)
			}
		})
	}
}
