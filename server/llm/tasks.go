package llm

import (
	"bytes"
	"encoding/json"
	"time"

	"telephone.computer/shared/sensitive"
)

// The task registry, ported from v1's server/common/llm/tasks.ts: model, effort, caps and timeouts per task.

// reasoningModel is the model of every text task (C81).
const reasoningModel = "gpt-6-luna"

// structured is one structured task: what a call asks for, how long it may take, and the schema its answer keeps to.
type structured struct {
	model  string
	effort string
	// maxOutputTokens caps the answer, reasoning included.
	maxOutputTokens int
	// timeout bounds one request; a slower one fails as a timeout, and is never sent again, since it may have run.
	timeout time.Duration
	// maxRequestBytes bounds the request body; callers bound their input, so a larger one is a bug.
	maxRequestBytes int
	schemaName      string
	schema          object
}

// structuredTask is a structured task's entry.
func structuredTask(task Task) structured {
	switch task {
	case ExtractWindow:
		return structured{
			model: reasoningModel, effort: "low",
			// Room for a window's memories (about 150 tokens each with citations and dates) and low-effort reasoning.
			maxOutputTokens: 16_384,
			// A window's many memories take longer than one memory's 20 s; a slower call fails the window as retryable.
			timeout: 60 * time.Second,
			// A window's evidence and prior memories; ingest splits a larger window into segments.
			maxRequestBytes: 512 << 10,
			schemaName:      "window_memories_v1", schema: extractSchema(),
		}
	case ClassifyReplyability:
		return structured{
			model: reasoningModel, effort: "low",
			// About 12 output tokens per target keeps a call's 100 targets near 1,200, with room for reasoning.
			maxOutputTokens: 8_192,
			timeout:         60 * time.Second,
			// A window's messages and targets; ingest splits a larger window into several calls.
			maxRequestBytes: 128 << 10,
			schemaName:      "window_replyability_v1", schema: replyabilitySchema(),
		}
	case DescribeMedia:
		return structured{
			model: reasoningModel, effort: "low",
			// The printed text of one image.
			maxOutputTokens: 1_024,
			timeout:         20 * time.Second,
			// A base64 image up to ImageBytesMax, and the prompt.
			maxRequestBytes: 17 << 20,
			schemaName:      "media_text_v1", schema: textSchema(),
		}
	case Embed, Transcribe:
	}
	return structured{}
}

// object is a JSON object whose members keep their order: a structured output's answer follows its schema's order,
// so content comes before the fields that cite it, as in v1.
type object []member

type member struct {
	key   string
	value any
}

// MarshalJSON writes the members in order.
func (o object) MarshalJSON() ([]byte, error) {
	var out bytes.Buffer
	out.WriteByte('{')
	for i, m := range o {
		if i > 0 {
			out.WriteByte(',')
		}
		key, err := json.Marshal(m.key)
		if err != nil {
			return nil, sensitive.NewErr(err)
		}
		value, err := json.Marshal(m.value)
		if err != nil {
			return nil, sensitive.NewErr(err)
		}
		out.Write(key)
		out.WriteByte(':')
		out.Write(value)
	}
	out.WriteByte('}')
	return out.Bytes(), nil
}

// closedObject is a strict schema's object: its properties, every one required, and no others.
func closedObject(properties object) object {
	required := make([]string, len(properties))
	for i, p := range properties {
		required[i] = p.key
	}
	return object{
		{"type", "object"}, {"properties", properties}, {"required", required}, {"additionalProperties", false},
	}
}

// textSchema is an answer that is one text.
func textSchema() object { return closedObject(object{{"text", object{{"type", "string"}}}}) }

// textLengthMax bounds a text answer: longer text is malformed, not a reading of one image.
const textLengthMax = 4_000
