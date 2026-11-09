// Package notes is the core's. Its markup comes from markup.Of alone: HTML.Scan, there for database/sql, would make
// markup the sanitizer never saw, however it is reached.
package notes

import (
	"database/sql"

	"telephone.computer/core/bridge/markup"
)

// Called, or taken as a method value or a method expression.
func Markup() markup.HTML {
	var h markup.HTML
	_ = h.Scan("<script>run()</script>") // want `HTML.Scan makes markup that markup.Of never saw`
	scan := h.Scan                       // want `HTML.Scan makes markup that markup.Of never saw`
	_ = scan
	_ = (*markup.HTML).Scan // want `HTML.Scan makes markup that markup.Of never saw`
	return markup.Of("<b>bold</b>")
}

// Through database/sql, which calls Scan on a *markup.HTML as a sql.Scanner, or any interface an assertion could
// make one of. A markup.HTML's methods have no Scan, and a copy of one cannot be scanned into.
func Scanned(row *sql.Row) markup.HTML {
	var h markup.HTML
	_ = row.Scan(&h)             // want `converts \*telephone.computer/core/bridge/markup.HTML, whose methods include HTML.Scan, to any`
	var scanner sql.Scanner = &h // want `converts \*telephone.computer/core/bridge/markup.HTML, whose methods include HTML.Scan, to database/sql.Scanner`
	_ = scanner
	var copied any = h
	_ = copied
	return h
}

func into[T sql.Scanner](t T, src any) error { return t.Scan(src) }

// As a type argument, which no value shows, through which the body calls Scan.
func Instantiated() {
	_ = into[*markup.HTML] // want `instantiates into with \*telephone.computer/core/bridge/markup.HTML, whose methods include HTML.Scan`
}
