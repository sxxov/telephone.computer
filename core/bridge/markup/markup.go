// Package markup is a message's formatting as its row stores it and both apps draw it, and the one sanitizer that makes
// it from a network's Matrix HTML (formatted_body). A row's markup column takes only the HTML type Sanitize returns
// (sqlc's override), so no markup reaches a row but through the sanitizer.
package markup

import (
	"database/sql/driver"
	"errors"
	"html"
	"net/url"
	"slices"
	"strconv"
	"strings"

	xhtml "golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// allowed are the elements markup keeps: the formatting the networks send as Matrix HTML (bold, italic, strikethrough,
// monospace, quotes, lists, links, spoilers and line breaks), each with only the attributes listed. Every other
// element is dropped and its text kept, but dropped's.
var allowed = map[atom.Atom][]string{
	atom.B: nil, atom.Strong: nil, atom.I: nil, atom.Em: nil, atom.U: nil,
	atom.S: nil, atom.Del: nil, atom.Strike: nil,
	atom.Code: nil, atom.Pre: nil, atom.Blockquote: nil,
	atom.P: nil, atom.Br: nil, atom.Ul: nil, atom.Ol: {"start"}, atom.Li: nil,
	atom.A: {"href"}, atom.Span: {"data-mx-spoiler"},
}

// dropped are the elements dropped with everything inside them: a reply's quoted fallback, which the row's reply_to
// stands for, and every element whose text the tokenizer reads raw, as a browser does, which would run, style or show
// it as other than the message's text. Those (true here) start raw text even written self-closed, as <script/>, and a
// plaintext's runs to the end.
var dropped = map[string]bool{
	"mx-reply": false, "head": false,
	"script": true, "style": true, "title": true, "textarea": true, "iframe": true, "noscript": true, "noembed": true,
	"noframes": true, "xmp": true, "plaintext": true,
}

// linkSchemes are the link targets markup keeps; a link to anything else keeps its text alone.
var linkSchemes = map[string]bool{"http": true, "https": true, "mailto": true, "tel": true}

const (
	// maxDepth is how deep allowed elements nest: a start tag deeper is dropped and its text kept, so no input nests
	// past what an app's renderer draws, and each end tag looks through no more open elements than this.
	maxDepth = 32
	// maxFormatted is the longest formatted_body read, a Matrix event's own limit in bytes. A longer one keeps no
	// markup, and the app draws the message's plain text.
	maxFormatted = 65536
	// maxListStart is the largest number a list starts at: four digits, as wide as an app draws a list's numbers.
	maxListStart = 9999
)

// HTML is markup Sanitize made: a message row's markup takes no other, so every row's has passed the sanitizer. Its
// zero value is no markup.
type HTML struct{ html string }

// String is the markup, as an app draws it.
func (h HTML) String() string { return h.html }

// Value stores the markup in its row, for database/sql.
func (h HTML) Value() (driver.Value, error) { return h.html, nil }

// errNotText is a markup column that holds no text.
var errNotText = errors.New("markup: the column holds no text")

// Scan reads a row's markup, for database/sql alone: Sanitize wrote it. Outside generated code, where sqlc's code reads
// rows, tools/analyzers/boundary refuses a call of it, and a *HTML given to database/sql or any interface.
func (h *HTML) Scan(src any) error {
	switch text := src.(type) {
	case string:
		h.html = text
	case []byte:
		h.html = string(text)
	default:
		return errNotText
	}
	return nil
}

// Sanitize returns a message's Matrix HTML (formatted_body) as the markup a message row stores and both apps draw: the
// elements and attributes allowed lists, with text escaped and every element it opened closed. It is the one place
// formatted_body is read.
func Sanitize(formatted string) HTML {
	if len(formatted) > maxFormatted {
		return HTML{}
	}
	return HTML{html: sanitize(formatted)}
}

// sanitize writes the allowed elements of formatted, in one pass of the tokenizer.
func sanitize(formatted string) string {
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
			if raw, ok := dropped[tok.Data]; ok {
				if tt == xhtml.StartTagToken || raw {
					skip++
				}
				continue
			}
			if _, ok := allowed[tok.DataAtom]; skip > 0 || !ok || len(open) == maxDepth ||
				(tok.DataAtom == atom.A && filterHref(tok) == "") {
				continue
			}
			writeStart(&out, tok)
			switch {
			case tok.DataAtom == atom.Br:
			case tt == xhtml.SelfClosingTagToken:
				closeAll(&out, []atom.Atom{tok.DataAtom})
			default:
				open = append(open, tok.DataAtom)
			}
		case xhtml.EndTagToken:
			if _, ok := dropped[tok.Data]; ok {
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

// writeStart writes an allowed element's start tag, with each of its allowed attributes whose value it keeps. The
// tokenizer keeps the first of an attribute written twice, as a browser does, so each is written once.
func writeStart(out *strings.Builder, tok xhtml.Token) {
	out.WriteString("<" + tok.Data)
	for _, a := range tok.Attr {
		if a.Namespace != "" || !slices.Contains(allowed[tok.DataAtom], a.Key) {
			continue
		}
		value := a.Val
		switch a.Key {
		case "href":
			value = filterHref(tok)
		case "start":
			if !listStart(value) {
				continue
			}
		}
		out.WriteString(" " + a.Key + `="` + html.EscapeString(value) + `"`)
	}
	out.WriteString(">")
}

// listStart reports whether a list's start is a number it may start at: written in digits alone, from 1 to
// maxListStart.
func listStart(value string) bool {
	n, err := strconv.Atoi(value)
	return err == nil && strconv.Itoa(n) == value && n >= 1 && n <= maxListStart
}

// filterHref returns a link's target if its scheme is one markup keeps, or "".
func filterHref(tok xhtml.Token) string {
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
