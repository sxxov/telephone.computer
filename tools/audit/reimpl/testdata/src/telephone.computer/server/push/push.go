package push

import (
	"crypto/sha256" // want `hashes with crypto/sha256 outside a signature check`
	"unicode"
)

const TokensMax = 400 // want `declares TokensMax again: use shared/window's`

const WaitMax = 20 // want `declares WaitMax again: use shared/window's`

const mediaCap = 16 * 1024 * 1024 // want `spells out the 16 MiB media bound`

func ChatKey(network, id string) [32]byte { // want `ChatKey builds a key that shared/chatkey owns`
	return sha256.Sum256([]byte("chat_key.v1" + network + id)) // want `a versioned digest domain outside shared/digest`
}

func windowKeyFor(id string) string { return id } // want `windowKeyFor builds a key that shared/window owns`

func han(r rune) bool { return unicode.Is(unicode.Han, r) } // want `segments Chinese text by hand`

const schema = "CREATE VIRTUAL TABLE t USING fts5(body, tokenize='unicode61')" // want `configures an FTS tokenizer by hand`

type secret struct{ value string }

func (secret) String() string { return "[redacted]" } // want `String redacts by hand`

var _ = []any{mediaCap, han, windowKeyFor, schema}
