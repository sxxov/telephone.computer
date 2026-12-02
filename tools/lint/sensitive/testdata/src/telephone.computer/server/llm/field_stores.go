package llm

import "telephone.computer/shared/sensitive"

type storedText struct{ Text string }

func storeText(text sensitive.Text) int {
	value := revealed(text)
	var dst storedText
	dst.Text = value // want `a revealed value goes where it may leave`
	return len(dst.Text)
}
