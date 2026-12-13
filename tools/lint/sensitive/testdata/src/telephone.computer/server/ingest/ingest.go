package ingest

import "telephone.computer/shared/sensitive"

// Prompt may read raw content: ingest is one of the two readers.
func Prompt(text sensitive.Text) sensitive.Text {
	return sensitive.NewText(sensitive.RevealText(text) + "?")
}

// Key may not read a secret, nor any reveal the analyzer names no readers for. It keeps only their lengths, facts the
// content path's flow rule allows, so the reveals are its only findings.
func Key(key sensitive.Secret, text sensitive.Text) (int, int) {
	return len(sensitive.RevealSecret(key)), // want `RevealSecret reveals a secret: only server/identity, server/llm, server/replica, server/billing, server/push/fcm, server/push/apns, server/google and core/push may`
		len(sensitive.RevealNewer(text)) // want `RevealNewer reveals a sensitive value, and no package may until the sensitive analyzer names its readers`
}
