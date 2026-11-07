package bridge

import (
	"html"
	"net/url"
	"slices"
	"strings"

	xhtml "golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// allowed are the elements markup keeps: the formatting the networks send as Matrix HTML (bold, italic, strikethrough,
// monospace, quotes, lists, links, spoilers and line breaks), each with only the attributes listed. Every other
// element is dropped and its text kept, but dropped's, whose text goes with them.
var allowed = map[atom.Atom][]string{
	atom.B: nil, atom.Strong: nil, atom.I: nil, atom.Em: nil, atom.U: nil,
	atom.S: nil, atom.Del: nil, atom.Strike: nil,
	atom.Code: nil, atom.Pre: nil, atom.Blockquote: nil,
	atom.P: nil, atom.Br: nil, atom.Ul: nil, atom.Ol: {"start"}, atom.Li: nil,
	atom.A: {"href"}, atom.Span: {"data-mx-spoiler"},
}

// dropped are the elements dropped with everything inside them: a reply's quoted fallback, which the row's reply_to
// stands for, and what a browser would run or style with.
var dropped = map[string]bool{"mx-reply": true, "script": true, "style": true, "head": true, "title": true}

// linkSchemes are the link targets markup keeps; a link to anything else keeps its text alone.
var linkSchemes = map[string]bool{"http": true, "https": true, "mailto": true, "tel": true}

// Markup is a message's Matrix HTML (formatted_body) as the markup a message row stores and both apps draw: the
// elements and attributes allowed lists, with text escaped and every element it opened closed. It is the one place
// formatted_body is read.
func Markup(formatted string) string {
	z := xhtml.NewTokenizer(strings.NewReader(formatted))
	var out strings.Builder
	var open []atom.Atom // the allowed elements open, innermost last
	skip := 0            // how deep inside a dropped element the tokenizer is
	for {
		tt := z.Next()
		if tt == xhtml.ErrorToken {
			break
		}
		tok := z.Token()
		switch tt {
		case xhtml.TextToken:
			if skip == 0 {
				out.WriteString(html.EscapeString(tok.Data))
			}
		case xhtml.StartTagToken, xhtml.SelfClosingTagToken:
			if dropped[tok.Data] {
				if tt == xhtml.StartTagToken {
					skip++
				}
				continue
			}
			attrs, ok := allowed[tok.DataAtom]
			if skip > 0 || !ok || (tok.DataAtom == atom.A && href(tok) == "") {
				continue
			}
			out.WriteString("<" + tok.Data)
			for _, a := range tok.Attr {
				if a.Namespace != "" || !slices.Contains(attrs, a.Key) {
					continue
				}
				value := a.Val
				if a.Key == "href" {
					value = href(tok)
				}
				out.WriteString(" " + a.Key + `="` + html.EscapeString(value) + `"`)
			}
			out.WriteString(">")
			switch {
			case tok.DataAtom == atom.Br:
			case tt == xhtml.SelfClosingTagToken:
				closeAll(&out, []atom.Atom{tok.DataAtom})
			default:
				open = append(open, tok.DataAtom)
			}
		case xhtml.EndTagToken:
			if dropped[tok.Data] {
				skip = max(skip-1, 0)
				continue
			}
			if skip > 0 {
				continue
			}
			// Close up to the innermost open element of this kind, closing what was left open inside it.
			for i := len(open) - 1; i >= 0; i-- {
				if open[i] == tok.DataAtom {
					closeAll(&out, open[i:])
					open = open[:i]
					break
				}
			}
		case xhtml.CommentToken, xhtml.DoctypeToken, xhtml.ErrorToken:
		}
	}
	closeAll(&out, open)
	return out.String()
}

// href is a link's target if its scheme is one markup keeps, or "".
func href(tok xhtml.Token) string {
	for _, a := range tok.Attr {
		if a.Key != "href" || a.Namespace != "" {
			continue
		}
		u, err := url.Parse(strings.TrimSpace(a.Val))
		if err != nil || !linkSchemes[strings.ToLower(u.Scheme)] {
			return ""
		}
		return u.String()
	}
	return ""
}

// closeAll closes the open elements, innermost first.
func closeAll(out *strings.Builder, open []atom.Atom) {
	for _, a := range slices.Backward(open) {
		out.WriteString("</" + a.String() + ">")
	}
}
