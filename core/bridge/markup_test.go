package bridge

import "testing"

func TestMarkupKeepsOnlyTheFormattingTheTimelineDraws(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ formatted, want string }{
		"plain text, escaped": {formatted: "a &lt; b &amp; c", want: "a &lt; b &amp; c"},
		"the formatting kept": {
			formatted: "<b>b</b> <i>i</i> <del>s</del> <code>c</code>",
			want:      "<b>b</b> <i>i</i> <del>s</del> <code>c</code>",
		},
		"a quote, a list, lines": {
			formatted: `<blockquote>q</blockquote><ol start="3"><li>x</li></ol>a<br/>b`,
			want:      `<blockquote>q</blockquote><ol start="3"><li>x</li></ol>a<br>b`,
		},
		"a link kept": {
			formatted: `<a href="https://example.org/?a=1&amp;b=2">x</a>`,
			want:      `<a href="https://example.org/?a=1&amp;b=2">x</a>`,
		},
		"a spoiler kept": {
			formatted: `<span data-mx-spoiler="why">s</span>`, want: `<span data-mx-spoiler="why">s</span>`,
		},
		"attributes dropped":   {formatted: `<b onclick="x()" style="color:red">b</b>`, want: "<b>b</b>"},
		"a script link's text": {formatted: `<a href="javascript:alert(1)">x</a>`, want: "x"},
		"an unknown element's text": {
			formatted: `<font color="red">red</font><img src="mxc://a/b">`, want: "red",
		},
		"a script, with its text": {formatted: "<script>alert(1)</script>hi", want: "hi"},
		"a reply's fallback, with its text": {
			formatted: "<mx-reply><blockquote>quoted</blockquote></mx-reply>reply", want: "reply",
		},
		"open elements closed":         {formatted: "<b><i>bold", want: "<b><i>bold</i></b>"},
		"elements closed out of order": {formatted: "<b><i>x</b>y</i>", want: "<b><i>x</i></b>y"},
		"a self-closed element":        {formatted: "<b/>x", want: "<b></b>x"},
		"a stray end":                  {formatted: "x</b>", want: "x"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := Markup(tc.formatted); got != tc.want {
				t.Errorf("Markup(%q) = %q, want %q", tc.formatted, got, tc.want)
			}
		})
	}
}
