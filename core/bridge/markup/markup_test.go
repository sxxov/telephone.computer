package markup

import (
	"strings"
	"testing"
)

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
			if got := Sanitize(tc.formatted).String(); got != tc.want {
				t.Errorf("Of(%q) = %q, want %q", tc.formatted, got, tc.want)
			}
		})
	}
}

// Input no network sends, as a hostile sender or a broken connector would: nothing in it runs, links anywhere but the
// web, mail or a phone, or nests deeper than the apps draw.
func TestMarkupOfHostileInputRunsNothing(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ formatted, want string }{
		// The tokenizer reads a script's text as raw text whatever its slash, as a browser does.
		"a self-closed script, with its text": {formatted: "<script/>alert(1)</script>hi", want: "hi"},
		"a textarea, with its text":           {formatted: "<textarea><b>x</b></textarea>hi", want: "hi"},
		"an iframe, with its text":            {formatted: `<iframe src="https://x.org">x</iframe>hi`, want: "hi"},
		"a noscript, with its text":           {formatted: "<noscript><b>x</b></noscript>hi", want: "hi"},
		"an xmp, with its text":               {formatted: "<xmp><b>x</b></xmp>hi", want: "hi"},
		"a plaintext, with the rest":          {formatted: "hi<plaintext><b>x</b>", want: "hi"},
		"javascript: behind an entity":        {formatted: `<a href="&#106;avascript:alert(1)">x</a>`, want: "x"},
		"javascript: behind a tab":            {formatted: `<a href="java&#x09;script:alert(1)">x</a>`, want: "x"},
		"javascript: behind spaces and case":  {formatted: `<a href="  JaVaScRiPt:alert(1)">x</a>`, want: "x"},
		"a data: link":                        {formatted: `<a href="data:text/html,<script>x</script>">x</a>`, want: "x"},
		"a vbscript: link":                    {formatted: `<a href="vbscript:msgbox(1)">x</a>`, want: "x"},
		"a quote inside an href": {
			formatted: `<a href="https://x.org/&quot; onclick=&quot;alert(1)">x</a>`,
			want:      `<a href="https://x.org/%22%20onclick=%22alert%281%29">x</a>`,
		},
		"an svg's link": {
			formatted: `<svg><a xlink:href="javascript:alert(1)">x</a></svg>`, want: "x",
		},
		"a duplicate href, the first kept once": {
			formatted: `<a href="https://x.org" href="javascript:alert(1)">x</a>`, want: `<a href="https://x.org">x</a>`,
		},
		"a duplicate start, the first kept once": {
			formatted: `<ol start="2" start="9"><li>x</li></ol>`, want: `<ol start="2"><li>x</li></ol>`,
		},
		"a list's start that is no number":   {formatted: `<ol start="x"><li>x</li></ol>`, want: `<ol><li>x</li></ol>`},
		"a list's start below one":           {formatted: `<ol start="0"><li>x</li></ol>`, want: `<ol><li>x</li></ol>`},
		"a list's start too large to draw":   {formatted: `<ol start="99999"><li>x</li></ol>`, want: `<ol><li>x</li></ol>`},
		"a list's start with a sign or text": {formatted: `<ol start="+3x"><li>x</li></ol>`, want: `<ol><li>x</li></ol>`},
		"nesting past the depth the apps draw keeps the text": {
			formatted: strings.Repeat("<b>", maxDepth+3) + "deep" + strings.Repeat("</b>", maxDepth+3),
			want:      strings.Repeat("<b>", maxDepth) + "deep" + strings.Repeat("</b>", maxDepth),
		},
		"input longer than a Matrix event keeps no markup": {
			formatted: "<b>" + strings.Repeat("x", maxFormatted) + "</b>", want: "",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := Sanitize(tc.formatted).String(); got != tc.want {
				t.Errorf("Of(%q) = %q, want %q", tc.formatted, got, tc.want)
			}
		})
	}
}
