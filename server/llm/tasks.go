package llm

import (
	"time"
)

// The task registry, ported from v1's server/common/llm/tasks.ts: model, effort, caps and timeouts per task.

// reasoningModel is the model of every text task (C81).
const reasoningModel = "gpt-6-luna"

type structuredTask struct {
	model  string
	effort string
	// maxOutputTokens caps the answer, reasoning included.
	maxOutputTokens int
	// timeout bounds one request; a slower one fails as a timeout, and is never sent again, since it may have run.
	timeout    time.Duration
	schemaName string
	schema     schemaObject
}

func findStructuredTask(task Task) structuredTask {
	switch task {
	case ExtractWindow:
		return structuredTask{
			model: reasoningModel, effort: "low",
			// Room for a window's memories (about 150 tokens each with citations and dates) and low-effort reasoning.
			maxOutputTokens: 16_384,
			// A window's many memories take longer than one memory's 20 s; a slower call fails the window as retryable.
			timeout:    60 * time.Second,
			schemaName: "window_memories_v1", schema: buildExtractSchema(),
		}
	case ClassifyReplyability:
		return structuredTask{
			model: reasoningModel, effort: "low",
			// About 12 output tokens per target keeps a call's 100 targets near 1,200, with room for reasoning.
			maxOutputTokens: 8_192,
			timeout:         60 * time.Second,
			schemaName:      "window_replyability_v1", schema: buildReplyabilitySchema(),
		}
	case DescribeMedia:
		return structuredTask{
			model: reasoningModel, effort: "low",
			// The printed text of one image.
			maxOutputTokens: 1_024,
			timeout:         20 * time.Second,
			schemaName:      "media_text_v1", schema: buildTextSchema(),
		}
	case GenerateSuggestion:
		return structuredTask{
			model: reasoningModel, effort: "low",
			// ReplyOptionsMax concise replies and low-effort reasoning; one legacy reply fit in 1,024.
			maxOutputTokens: 2_048,
			// A suggestion is interactive: past v1's deadline the person has moved on.
			timeout:    20 * time.Second,
			schemaName: "reply_suggestion_options_v1", schema: buildReplyOptionsSchema(),
		}
	case JudgeSuggestions:
		return structuredTask{
			model: reasoningModel, effort: "low",
			// Integer scores and low-effort reasoning, as v1's judge had.
			maxOutputTokens: 2_048,
			// The evals run offline, so the judge waits longer than an interactive call.
			timeout:    60 * time.Second,
			schemaName: "suggestion_scores_v1", schema: buildJudgeScoresSchema(),
		}
	case Embed, Transcribe:
	}
	return structuredTask{}
}
