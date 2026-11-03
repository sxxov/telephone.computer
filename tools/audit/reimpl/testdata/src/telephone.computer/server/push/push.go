package push

import (
	"crypto/sha256" // want `hashes with crypto/sha256 outside a signature check`
	"unicode"
)

const MessagesMax = 400 // want `declares MessagesMax again`

const mediaCap = 16 * 1024 * 1024 // want `spells out the 16 MiB media bound`

func ChatKey(network, id string) [32]byte { // want `ChatKey builds a chat or window key`
	return sha256.Sum256([]byte("chat_key.v1" + network + id)) // want `a versioned digest domain outside digest.Sum`
}

func windowKeyFor(id string) string { return id } // want `windowKeyFor builds a chat or window key`

func han(r rune) bool { return unicode.Is(unicode.Han, r) } // want `segments Chinese text by hand`

const schema = "CREATE VIRTUAL TABLE t USING fts5(body, tokenize='unicode61')" // want `configures an FTS tokenizer by hand`

type secret struct{ value string }

func (secret) String() string { return "[redacted]" } // want `String redacts by hand`

var _ = []any{mediaCap, han, windowKeyFor, schema}
