package main

import "strings"

// quotedEscapes undoes v1's quoting in one pass, so an escaped escape stays one.
var quotedEscapes = strings.NewReplacer("&amp;", "&", "&lt;", "<", "&gt;", ">", "&quot;", `"`)

// unescapeQuoted is a quoted attribute's or element's text as it was before v1's worker quoted it.
func unescapeQuoted(text string) string { return quotedEscapes.Replace(text) }
