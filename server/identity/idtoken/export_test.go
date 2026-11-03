package idtoken

// The clock skew a token's time claims are allowed, and how long the keys are trusted and refetched after.
const (
	Leeway       = leeway
	KeysFresh    = keysFresh
	RefetchAfter = refetchAfter
)
