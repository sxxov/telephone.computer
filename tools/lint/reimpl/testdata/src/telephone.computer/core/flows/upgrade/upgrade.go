// Package upgrade stubs core/flows/upgrade, the one package whose tests may name digest.StoredValue: a file of it that
// is no test is code a build can ship, so the domain counts there as anywhere else.
package upgrade

import "telephone.computer/shared/digest"

// Shown hashes a stored value outside the package's tests.
var Shown = digest.Sum(digest.StoredValue, "row") // want `names digest.StoredValue outside core/flows/upgrade's tests`
