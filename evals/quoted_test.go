package main

import "testing"

// A quote's text is what it held before quoting, its escapes undone once, so an escaped escape stays one.
func TestAQuotesTextIsUnescapedOnce(t *testing.T) {
	t.Parallel()
	if got := unescapeQuoted(`Tom &amp;lt;3 &quot;nasi&quot; &amp; teh`); got != `Tom &lt;3 "nasi" & teh` {
		t.Errorf("unescapeQuoted = %q", got)
	}
}
