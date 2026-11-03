// Package migrate is a shared package that owns nothing reimpl guards: it is counted like the core.
package migrate

import "telephone.computer/shared/digest"

// LegacyKey hashes under a domain of its own.
func LegacyKey(id string) string {
	return digest.Sum("legacy_key.v1", id) // want `passes digest.Sum a domain not declared in shared/digest`
}

const cap = 16 << 20 // want `spells out the 16 MiB media bound`

func (r row) String() string { return "[redacted]" } // want `String redacts by hand`

type row struct{}

// A constant string built with + is no number.
const quoted = `"` + "x" + `"`

var _ = []any{cap, quoted}
