// Package chatkey stubs shared/chatkey, which owns chat keys: it may name its functions after them, and is held to
// shared/digest's domains like everyone else.
package chatkey

import "telephone.computer/shared/digest"

// ChatKey hashes under a declared domain.
func ChatKey(id string) string { return digest.Sum(digest.ChatKey, id) }

// Legacy hashes under a domain of its own.
func Legacy(id string) string {
	return digest.Sum("chat_key.v0", id) // want `passes digest.Sum a domain not declared in shared/digest`
}

// A versioned domain is shared/digest's to declare.
const note = "chat_key.v1" // want `a versioned digest domain outside shared/digest`

var _ = note
