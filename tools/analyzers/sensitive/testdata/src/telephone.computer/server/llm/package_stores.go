package llm

import (
	"fmt"
	"io"
	"net/url"

	"telephone.computer/shared/sensitive"
)

var _, initializedContent = openTextPair(sensitive.Text{}) // want `a revealed value goes where it may leave`

var initializedPublic, _ = openTextPair(sensitive.Text{})

// A function literal a package variable's initializer holds is judged as a function's body is.
var printsInLiteral = func(t sensitive.Text) {
	fmt.Println(revealed(t)) // want `a revealed value goes where it may leave`
}

var returnsFromLiteral = func(t sensitive.Text) string {
	return revealed(t) // want `a revealed value goes where it may leave`
}

var countsInLiteral = func(t sensitive.Text) int { return len(revealed(t)) }

// So is one inside a package-level composite literal.
var heldLiterals = struct{ run func(sensitive.Text) }{run: func(t sensitive.Text) {
	fmt.Println(revealed(t)) // want `a revealed value goes where it may leave`
}}

// What an initializer hands another package's call is judged where it is handed.
var packageText sensitive.Text

var printedCount, _ = fmt.Println(revealed(packageText)) // want `a revealed value goes where it may leave`

// Another package's struct literal is reported where it takes the value and where the variable keeps it, as an
// assignment of one in a function's body is.
var foreignStruct = url.URL{Path: revealed(packageText)} // want `a revealed value goes where it may leave` `a revealed value goes where it may leave`

// An error made outside the content path is judged in a literal's body as in a function's.
var printsForeignInLiteral = func() {
	fmt.Println(io.EOF) // want `an error made outside server/ingest and server/llm goes where it may leave`
}
