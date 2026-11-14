// Package notes is the core's. Its markup comes from markup.Of alone: HTML.Scan, there for database/sql, would make
// markup the sanitizer never saw, however it is reached. reach's own test has each form of each kind.
package notes

import (
	"database/sql"

	"telephone.computer/core/bridge/markup"
)

// Called.
func Markup() markup.HTML {
	var h markup.HTML
	_ = h.Scan("<script>run()</script>") // want `HTML.Scan makes markup that markup.Of never saw`
	return markup.Of("<b>bold</b>")
}

// Through database/sql, which calls Scan on a *markup.HTML as a sql.Scanner.
func Scanned(row *sql.Row) markup.HTML {
	var h markup.HTML
	_ = row.Scan(&h) // want `converts \*telephone.computer/core/bridge/markup.HTML, whose methods include HTML.Scan, to any`
	return h
}

func into[T sql.Scanner](t T, src any) error { return t.Scan(src) }

// As a type argument, which no value shows, through which the body calls Scan.
func Instantiated() {
	_ = into[*markup.HTML] // want `instantiates into with \*telephone.computer/core/bridge/markup.HTML, whose methods include HTML.Scan`
}
