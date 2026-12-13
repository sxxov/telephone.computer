package ingest

import (
	"bytes"
	"encoding/json"
	"strings"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// The pipeline's own reads of content, all here but the quoting of memories and messages (memory.go, message.go). Each
// returns content only as a new sensitive value, or a fact about it that holds none of it.

func isBlankText(text sensitive.Text) bool {
	return strings.TrimSpace(sensitive.RevealText(text)) == ""
}

func foldText(texts []sensitive.Text) sensitive.Text {
	var kept []string
	for _, text := range texts {
		if !isBlankText(text) {
			kept = append(kept, sensitive.RevealText(text))
		}
	}
	return sensitive.NewText(strings.Join(kept, "\n"))
}

// quoteText is media's derived text as its message reads it: labelled by its origin and quoted as a JSON string, so
// it stays data the model reads about the message, never text the sender typed or an instruction.
func quoteText(label string, text sensitive.Text) (sensitive.Text, error) {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(sensitive.RevealText(text)); err != nil {
		return sensitive.Text{}, sensitive.WrapErr(err)
	}
	return sensitive.NewText("[" + label + "] " + strings.TrimSuffix(out.String(), "\n")), nil
}

// splitTextChunks returns texts as embedding inputs: joined a line apart up to llm.EmbedInputBytesMax each, each text
// kept whole where it fits and cut where it alone does not, and sampled evenly across the window past
// llm.EmbedInputsMax.
func splitTextChunks(texts []sensitive.Text) []sensitive.Text {
	var out []string
	current := ""
	for _, text := range texts {
		cut, _ := llm.CutToMeasure(sensitive.NewText(strings.TrimSpace(sensitive.RevealText(text))), llm.EmbedInputBytesMax,
			llm.TextBytes)
		s := sensitive.RevealText(cut)
		switch joined := current + "\n" + s; {
		case s == "":
		case current == "":
			current = s
		case len(joined) <= llm.EmbedInputBytesMax:
			current = joined
		default:
			out = append(out, current)
			current = s
		}
	}
	if current != "" {
		out = append(out, current)
	}
	if len(out) > llm.EmbedInputsMax {
		sampled := make([]string, llm.EmbedInputsMax)
		for i := range sampled {
			sampled[i] = out[i*len(out)/llm.EmbedInputsMax]
		}
		out = sampled
	}
	inputs := make([]sensitive.Text, len(out))
	for i, s := range out {
		inputs[i] = sensitive.NewText(s)
	}
	return inputs
}

// keepTextsWithin is texts taken in order while they fit most bytes of a request body together, each a JSON string
// and its separator, as v1's suggestion input kept them.
func keepTextsWithin(texts []sensitive.Text, most int) []sensitive.Text {
	var kept []sensitive.Text
	for _, text := range texts {
		n := llm.MeasureBody(text) + 1
		if n > most {
			break
		}
		most -= n
		kept = append(kept, text)
	}
	return kept
}
