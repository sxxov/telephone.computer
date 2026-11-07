// Package session is inside server/identity, which checks credentials: it may read a secret, never raw content.
package session

import "telephone.computer/shared/sensitive"

func Check(token sensitive.Secret, text sensitive.Text) (bool, int) {
	return sensitive.RevealSecret(token) == "valid",
		len(sensitive.RevealText(text)) // want `RevealText reveals raw content: only server/ingest and server/llm may`
}

func Issued(token sensitive.Secret) string {
	return sensitive.RevealSecret(token) // want `a revealed secret goes where it may leave`
}
