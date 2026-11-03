// Package searchtext stubs shared/searchtext, which owns the search tokenizer and the query bound.
package searchtext

import "unicode"

// Its own bound, tokenizer and segmentation are not counted.
const QueryMaxLength = 256

const Tokenizer = "tokenize='unicode61'"

func han(r rune) bool { return unicode.Is(unicode.Han, r) }

// A window bound is shared/window's.
const MessagesMax = 400 // want `declares MessagesMax again: use shared/window's`

var _ = han
