// Package window stubs shared/window, which owns window keys and the window bounds.
package window

import "unicode"

// Its own bounds, the media bound spelled out where it is declared, and its own key are not counted.
const (
	TokensMax     = 24_000
	MediaBytesMax = 16 << 20
	WaitMax       = 30_000
)

func windowKey(id string) string { return id }

// What another owner holds is counted here as anywhere.

const QueryMaxLength = 256 // want `declares QueryMaxLength again: use shared/searchtext's`

func chatKeyOf(id string) string { return id } // want `chatKeyOf builds a key that shared/chatkey owns`

func han(r rune) bool { return unicode.Is(unicode.Han, r) } // want `segments Chinese text by hand`

var _ = []any{windowKey, chatKeyOf, han}
