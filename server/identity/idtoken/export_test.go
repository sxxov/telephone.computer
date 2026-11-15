package idtoken

// The clock skew a token's time claims are allowed, how long the keys are trusted and refetched after, and the most of
// a key set a fetch reads.
const (
	Leeway       = leeway
	KeysFresh    = keysFresh
	RefetchAfter = refetchAfter
	KeysBytesMax = keysBytesMax
)

// Refusal is the Err value a check refuses with for go-jose's refusal of a token's claims.
var Refusal = refusal
