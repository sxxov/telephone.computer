package search

import (
	"telephone.computer/shared/digest"
	. "telephone.computer/shared/digest"
)

const domain = "search_cursor.v2" // want `a versioned digest domain outside shared/digest`

// Page hashes under a domain shared/digest declares, qualified, parenthesized or dot-imported.
func Page(id string) string {
	return digest.Sum(digest.SearchPage, id) + digest.Sum((digest.ChatKey), id) + Sum(SearchPage, id)
}

// Cursor passes digest.Sum domains of its own.
func Cursor(id, name string) string {
	return digest.Sum(domain, id) + // want `passes digest.Sum a domain not declared in shared/digest`
		digest.Sum("search_page.v1", id) + // want `passes digest.Sum a domain not declared in shared/digest`
		digest.Sum("search_page", id) + // want `passes digest.Sum a domain not declared in shared/digest`
		digest.Sum(digest.Domain(name), id) + // want `passes digest.Sum a domain not declared in shared/digest`
		digest.Sum(digest.Untyped, id) + // want `passes digest.Sum a domain not declared in shared/digest`
		Sum(Domain(name), id) // want `passes digest.Sum a domain not declared in shared/digest`
}

// sum could be called with any domain.
var sum = digest.Sum // want `takes digest.Sum as a value`

// Version is a plain word that ends in a version but is no domain: not counted when it lacks the dot.
const Version = "v2"
