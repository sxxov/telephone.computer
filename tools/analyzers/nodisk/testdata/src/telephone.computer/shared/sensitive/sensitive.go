// Package sensitive is a stub of shared/sensitive's text.
package sensitive

type Text struct{ reveal func() string }

func RevealText(text Text) string { return text.reveal() }
