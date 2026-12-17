package tokens

import (
	"slices"
)

// shape is the keys a leaf's mapping holds: every required one, and any optional one.
type shape struct{ required, optional []string }

func (s shape) listKeys() []string { return append(slices.Clip(s.required), s.optional...) }

// shapeAppearances are a colour's values, in order.
var shapeAppearances = []string{"light", "dark"}

// The shapes the readers take, each named once: kinds lists them per platform, and a family's fields are their union.
var (
	// A colour of the app's own: on iOS with the values Increase Contrast draws, and on Android with the appearances
	// its XML takes as resources.
	iosColourShape     = shape{shapeAppearances, []string{"contrast"}}
	androidColourShape = shape{shapeAppearances, []string{"resource"}}
	// An iOS system colour, written alone.
	systemColourShape = shape{required: []string{"system"}}
	// The values Increase Contrast draws.
	contrastShape    = shape{required: shapeAppearances}
	iosRoleShape     = shape{[]string{"weight", "strong"}, []string{"style", "size"}}
	androidRoleShape = shape{required: []string{"size", "leading", "weight", "strong", "tracking", "break"}}
	springShape      = shape{required: []string{"dampingRatio", "stiffness"}}
	// A wait before the app acts on what the person did, as Ask asks only once its words rest.
	pauseShape = shape{required: []string{"milliseconds"}}
)
