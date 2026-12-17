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
	}, shared: true, grouped: true, read: readColourValue},
	"typography": {what: "a type role", shapes: [2][]shape{ios: {iosRoleShape}, android: {androidRoleShape}},
		read: readTypeValue},
	"space":  {what: "a length", shared: true, read: readLengthValue},
	"layout": {what: "a length", shared: true, read: readLengthValue},
	"radius": {what: "a length", shared: true, read: readLengthValue},
	"size":   {what: "a length", shared: true, read: readLengthValue},
	"count":  {what: "a count", shared: true, read: readCountValue},
	"share":  {what: "a share", shared: true, read: readShareValue},
	"motion": {what: "a spring or a pause", shapes: [2][]shape{
		ios:     {springShape, pauseShape},
		android: {springShape, pauseShape},
	}, shared: true, read: readMotionValue},
}

// listFields returns the keys a leaf takes on any of the platforms on: the union of their shapes' keys.
func (k kind) listFields(on ...platform) []string {
	var all []string
	for _, p := range on {
		for _, s := range k.shapes[p] {
			all = append(all, s.listKeys()...)
		}
	}
	slices.Sort(all)
	return slices.Compact(all)
}

// isLeaf reports whether a node, not split by platform, is one value: a scalar where values are, or else a mapping with
// a value that is not a mapping, as every shape requires; a mapping of mappings is a group. It reads values, not keys,
// so each token of a group named as fields, as wash.light, is refused at its own path, and so is a colour that lacks
// light or misspells every field.
func (k kind) isLeaf(n *yaml.Node) bool {
	if len(k.listFields(ios, android)) == 0 {
		return n.Kind == yaml.ScalarNode
	}
	if n.Kind != yaml.MappingNode {
		return false
	}
	all, err := listEntries(n)
	return err == nil && slices.ContainsFunc(all, func(e entry) bool { return e.value.Kind != yaml.MappingNode })
}

// parseValue reads a leaf on p, first failing on a field only the other platform's shapes take, which would reach no
// output on p.
func (k kind) parseValue(n *yaml.Node, p platform) (any, error) {
	other := 1 - p
	if n.Kind == yaml.MappingNode {
		for _, key := range listKeys(n) {
			if !slices.Contains(k.listFields(p), key) && slices.Contains(k.listFields(other), key) {
				return nil, fmt.Errorf("%s is %s's alone: write it under %s", key, platformNames[other], platforms[other])
			}
		}
	}
	return k.read(n, p)
}
