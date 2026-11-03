package search

import "telephone.computer/shared/digest"

const domain = "search_cursor.v2"

// Cursor hashes through shared/digest: its versioned domains are digest.Sum's to hold.
func Cursor(id string) string {
	return digest.Sum(domain, id) + digest.Sum("search_page.v1", id)
}

// Version is a plain word that ends in a version but is no domain: not counted when it lacks the dot.
const Version = "v2"
