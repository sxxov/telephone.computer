// Package notes is the core's. Its markup comes from markup.Sanitize alone: HTML.Scan, there for database/sql, would
// make markup the sanitizer never saw, however it is reached. reach's own test has each form of each kind.
package notes

import (
	"database/sql"

	"telephone.computer/core/bridge/markup"
)

// Called.
func Markup() markup.HTML {
	var h markup.HTML
	_ = h.Scan("<script>run()</script>") // want `HTML.Scan makes markup that markup.Sanitize never saw`
	return markup.Sanitize("<b>bold</b>")
}

// Through database/sql, which calls Scan on a *markup.HTML as a sql.Scanner.
func Scanned(row *sql.Row) markup.HTML {
	var h markup.HTML
	_ = row.Scan(&h) // want `converts \*telephone.computer/core/bridge/markup.HTML, whose methods include HTML.Scan, to any`
	return h
}

func into[T sql.Scanner](t T, src any) error { return t.Scan(src) }

func scanInto[T any](row *sql.Row) T {
	var v T
	_ = row.Scan(&v)
	return v
}

// As a type argument, which no value shows, through which the body calls Scan: a pointer, or a markup.HTML itself,
// whose variable the body scans into by its address, as sql.Null[T].Scan scans into &n.V.
func Instantiated(row *sql.Row) {
	_ = into[*markup.HTML]         // want `instantiates into with \*telephone.computer/core/bridge/markup.HTML, whose methods or its pointer's include HTML.Scan`
	_ = scanInto[markup.HTML](row) // want `instantiates scanInto with telephone.computer/core/bridge/markup.HTML, whose methods or its pointer's include HTML.Scan`
	var n sql.Null[markup.HTML]    // want `instantiates Null with telephone.computer/core/bridge/markup.HTML, whose methods or its pointer's include HTML.Scan`
	_ = row.Scan(&n)
}
