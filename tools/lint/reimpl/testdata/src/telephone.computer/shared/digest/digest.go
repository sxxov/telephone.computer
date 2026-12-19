// Package digest stubs shared/digest, which owns hashing and the digest domains: nothing it does about them is counted.
package digest

import "crypto/sha256"

type Domain string

const (
	ChatKey     Domain = "chat_key.v1"
	SearchPage  Domain = "search_page.v1"
	StoredValue Domain = "stored_value.v1"
)

// untyped is a constant of shared/digest that is no Domain: it does not count as declared.
const untyped = "untyped.v1"

func Sum(domain Domain, value any) string {
	sum := sha256.Sum256([]byte(domain))
	return string(sum[:])
}

// Its own package may pass Sum anything: it is where the domains are declared.
var _ = Sum("stub.v1", nil) + Sum(untyped, nil)

// Untyped is reachable from outside so the samples can try it.
const Untyped = untyped
