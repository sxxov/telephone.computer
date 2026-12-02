package llm

import "telephone.computer/shared/sensitive"

func KeepPublicText(_ string) {}

func openTextArgument(text sensitive.Text) {
	value := revealed(text)
	KeepPublicText(value) // want `a revealed value goes where it may leave`
}

type textReceiver struct{}

func (textReceiver) KeepPublicText(_ string) {}

func openMethodArgument(text sensitive.Text) {
	value := revealed(text)
	textReceiver.KeepPublicText(textReceiver{}, value) // want `a revealed value goes where it may leave`
}

func openTextPair(text sensitive.Text) (string, string) { return "public", revealed(text) }

func keepTextPair(first, second string) { _ = &first }

func passTextPair(text sensitive.Text) {
	keepTextPair(openTextPair(text)) // the revealed second result stays in a closed parameter
}
