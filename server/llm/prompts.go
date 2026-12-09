package llm

import (
	_ "embed" // the prompts are compiled in
	"strings"

	"telephone.computer/shared/digest"
)

// The structured tasks' prompts, their bytes as v1's server/common/llm/prompts held them but for the cuts the evals
// passed (extract_window's calendar entries, generate_suggestion's one cut): the evals measure these bytes, and a
// change to one is a prompt change, gated by mise run eval.
var (
	//go:embed prompts/extract_window.md
	extractWindowPrompt string
	//go:embed prompts/classify_replyability.md
	classifyReplyabilityPrompt string
	//go:embed prompts/describe_media.md
	describeMediaPrompt string
	//go:embed prompts/generate_suggestion.md
	generateSuggestionPrompt string
)

// revisionLength is how many hex digits of the digest name a revision, as many as v1's.
const revisionLength = 12

// prompt is one task's instructions and the revision that names their exact bytes.
type prompt struct {
	text, revision string
}

// findPrompt returns a structured task's prompt: the file trimmed, as the model reads it, and the revision of its
// bytes.
func findPrompt(task Task) prompt {
	var file string
	switch task {
	case ExtractWindow:
		file = extractWindowPrompt
	case ClassifyReplyability:
		file = classifyReplyabilityPrompt
	case DescribeMedia:
		file = describeMediaPrompt
	case GenerateSuggestion:
		file = generateSuggestionPrompt
	case Embed, Transcribe:
		return prompt{} // no prompt: the model takes the input alone
	case JudgeSuggestions:
		return prompt{} // the evals hold the judge's prompt, so what they measure stays theirs
	}
	return prompt{text: strings.TrimSpace(file), revision: digest.Sum(digest.PromptRevision, file)[:revisionLength]}
}
