// Package sensitive stubs shared/sensitive, which owns redaction.
package sensitive

import "crypto/sha256" // want `hashes with crypto/sha256 outside a signature check`

// Text redacts itself: that is what this package is for.
type Text struct{ value string }

func (Text) String() string { return "[redacted]" }

// Fingerprint hashes by hand, which is shared/digest's to do.
func Fingerprint(t Text) [32]byte { return sha256.Sum256([]byte(t.value)) }
