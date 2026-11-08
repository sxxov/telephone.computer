package tokens

import (
	"fmt"
	"slices"

	"gopkg.in/yaml.v3"
)

// kind is how a family's leaves are written and read.
type kind struct {
	what    string                                      // what a leaf is, for messages
	shapes  [2][]shape                                  // the shapes its reader takes on each platform; none for a scalar
	shared  bool                                        // whether one value may serve both platforms
	grouped bool                                        // whether every token sits in a group
	read    func(n *yaml.Node, p platform) (any, error) // a leaf's value on one platform
}

// kinds are the families a file may have, by key; the file's order is the output's. A colour sits in a group, as
// text.primary does: a colour is a static member of SwiftUI's ShapeStyle, so a colour of one word could take a name
// SwiftUI's own colours have, as red, and make every use of it ambiguous.
var kinds = map[string]kind{
	"color": {what: "a colour", shapes: [2][]shape{
		ios:     {iosColourShape, systemColourShape},
		android: {androidColourShape},
	}, shared: true, grouped: true, read: readColour},
	"typography": {what: "a type role", shapes: [2][]shape{ios: {iosRoleShape}, android: {androidRoleShape}},
		read: readType},
	"space":  {what: "a length", shared: true, read: readLength},
	"layout": {what: "a length", shared: true, read: readLength},
	"radius": {what: "a length", shared: true, read: readLength},
	"size":   {what: "a length", shared: true, read: readLength},
	"count":  {what: "a count", shared: true, read: readCount},
	"share":  {what: "a share", shared: true, read: readShare},
	"motion": {what: "a spring", shapes: [2][]shape{ios: {springShape}, android: {springShape}}, shared: true,
		read: readSpring},
}

// fields are the keys a leaf takes on any of the platforms on: the union of their shapes' keys.
func (k kind) fields(on ...platform) []string {
	var all []string
	for _, p := range on {
		for _, s := range k.shapes[p] {
			all = append(all, s.keys()...)
		}
	}
	slices.Sort(all)
	return slices.Compact(all)
}

// leaf reports whether a node, not split by platform, is one value: a scalar where values are, or else a mapping with a
// value that is not a mapping, as every shape requires; a mapping of mappings is a group. It reads values, not keys, so
// each token of a group named as fields, as wash.light, is refused at its own path, and so is a colour that lacks light
// or misspells every field.
func (k kind) leaf(n *yaml.Node) bool {
	if len(k.fields(ios, android)) == 0 {
		return n.Kind == yaml.ScalarNode
	}
	if n.Kind != yaml.MappingNode {
		return false
	}
	all, err := entries(n)
	return err == nil && slices.ContainsFunc(all, func(e entry) bool { return e.value.Kind != yaml.MappingNode })
}

// value reads a leaf on p, first failing on a field only the other platform's shapes take, which would reach no output
// on p.
func (k kind) value(n *yaml.Node, p platform) (any, error) {
	other := 1 - p
	if n.Kind == yaml.MappingNode {
		for _, key := range keys(n) {
			if !slices.Contains(k.fields(p), key) && slices.Contains(k.fields(other), key) {
				return nil, fmt.Errorf("%s is %s's alone: write it under %s", key, platformNames[other], platforms[other])
			}
		}
	}
	return k.read(n, p)
}

// shape is the keys a leaf's mapping holds: every required one, and any optional one.
type shape struct{ required, optional []string }

func (s shape) keys() []string { return append(slices.Clip(s.required), s.optional...) }

// appearances are a colour's values, in order.
var appearances = []string{"light", "dark"}

// The shapes the readers take, each named once: kinds lists them per platform, and a family's fields are their union.
var (
	// A colour of the app's own: on iOS with the values Increase Contrast draws, and on Android with the appearances
	// its XML takes as resources.
	iosColourShape     = shape{appearances, []string{"contrast"}}
	androidColourShape = shape{appearances, []string{"resource"}}
	// An iOS system colour, written alone.
	systemColourShape = shape{required: []string{"system"}}
	// The values Increase Contrast draws.
	contrastShape    = shape{required: appearances}
	iosRoleShape     = shape{[]string{"weight", "strong"}, []string{"style", "size"}}
	androidRoleShape = shape{required: []string{"size", "leading", "weight", "strong", "tracking", "break"}}
	springShape      = shape{required: []string{"dampingRatio", "stiffness"}}
)
