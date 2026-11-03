package llm

import "telephone.computer/shared/sensitive"

// Body may read raw content: llm is one of the two readers.
func Body(text sensitive.Text, media sensitive.Media) ([]byte, error) {
	return encode([]any{sensitive.RevealText(text), sensitive.RevealMedia(media)})
}
