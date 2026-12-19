package upgrade_test

import "telephone.computer/shared/digest"

// shown is how the package's tests write an upgrade fixture's golden: a stored value's digest, beside the stamped
// databases that hold the value. Not counted.
var shown = digest.Sum(digest.StoredValue, "row")
