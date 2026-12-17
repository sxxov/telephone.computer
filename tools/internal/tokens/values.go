package tokens

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"
)

// The values a token may hold, and how each is read from its node. A reader fails with what is wrong, and walkGroup
// adds where. Every field a reader takes reaches an output; one that would reach none is refused.

// rgbaValue is a colour: red, green and blue from 0 to 255, at an opacity from 0 to 1.
type rgbaValue struct {
	r, g, b uint8
	a       float64
}

// colourValue is a colour token on one platform: its light and dark values; on iOS, the values Increase Contrast draws,
// or instead the system colour it is; and on Android, the appearances Android's XML takes it in as a resource.
type colourValue struct {
	light, dark rgbaValue
	contrast    *[2]rgbaValue
	system      string
	resource    [2]bool // light, dark
}

// iosTypeValue is a type role on iOS: a system text style, or a fixed size when size is set, and its weights.
type iosTypeValue struct {
	style, weight, strong string
	size                  float64
}

// androidTypeValue is a type role on Android: Material's scale in sp, its weights, and how its lines break.
type androidTypeValue struct {
	size, leading, tracking float64
	weight, strong          int
	lineBreak               string
}

// springValue is a spring for a mass of 1.
type springValue struct{ dampingRatio, stiffness float64 }

// pauseValue is a wait in whole milliseconds, above 0.
type pauseValue int

// lengthValue is points on iOS and dp on Android.
type lengthValue float64

// countValue is how many of a thing a component draws, as the lines a field grows to: a whole number above 0.
type countValue int

// shareValue is a part of a whole, as an avatar's initials are of its size: above 0, and at most 1.
type shareValue float64

// parseFields reads a mapping's keys: the shape's required ones must be there, and every key must be one of the
// shape's.
func parseFields(n *yaml.Node, s shape) (map[string]*yaml.Node, error) {
	names := s.listKeys()
	if n.Kind != yaml.MappingNode {
		return nil, fmt.Errorf("found %s, where a mapping of %s goes", describeFound(n), strings.Join(names, ", "))
	}
	all, err := listEntries(n)
	if err != nil {
		return nil, err
	}
	got := map[string]*yaml.Node{}
	for _, e := range all {
		if !slices.Contains(names, e.key.Value) {
			return nil, fmt.Errorf("%s is not a field here: the fields are %s", e.key.Value, strings.Join(names, ", "))
		}
		got[e.key.Value] = e.value
	}
	for _, key := range s.required {
		if got[key] == nil {
			return nil, fmt.Errorf("%s is missing", key)
		}
	}
	return got, nil
}

// hasRequiredKey reports whether a node is a mapping with any of the shape's required keys.
func hasRequiredKey(n *yaml.Node, s shape) bool {
	return n.Kind == yaml.MappingNode && slices.ContainsFunc(listKeys(n), func(key string) bool {
		return slices.Contains(s.required, key)
	})
}

func parseNumber(n *yaml.Node) (float64, error) {
	if n.Kind != yaml.ScalarNode || (n.Tag != "!!int" && n.Tag != "!!float") {
		return 0, fmt.Errorf("%s is not a number", describeFound(n))
	}
	return strconv.ParseFloat(n.Value, 64)
}

func parsePositive(n *yaml.Node) (float64, error) {
	v, err := parseNumber(n)
	if err == nil && v <= 0 {
		err = fmt.Errorf("%s is not above 0", n.Value)
	}
	return v, err
}

func parseChoice(n *yaml.Node, what string, values []string) (string, error) {
	if n.Kind != yaml.ScalarNode || !slices.Contains(values, n.Value) {
		return "", fmt.Errorf("%s is not %s: one of %s", describeFound(n), what, strings.Join(values, ", "))
	}
	return n.Value, nil
}

// iosSystemColours are the UIKit colours a token may be, by their names in UIColor: the label, fill, background and
// separator colours, which adapt to the appearance and to Increase Contrast by themselves.
var iosSystemColours = []string{"label", "secondaryLabel", "tertiaryLabel", "quaternaryLabel", "placeholderText",
	"systemFill", "secondarySystemFill", "tertiarySystemFill", "quaternarySystemFill", "systemBackground",
	"secondarySystemBackground", "tertiarySystemBackground", "systemGroupedBackground",
	"secondarySystemGroupedBackground", "tertiarySystemGroupedBackground", "separator", "opaqueSeparator"}

// ListIOSSystemColourValues returns the UIKit colours a colour token may be on iOS: DesignSystem's to draw, and a
// feature module's never.
func ListIOSSystemColourValues() []string { return slices.Clone(iosSystemColours) }

func readColourValue(n *yaml.Node, p platform) (any, error) {
	if p == ios && hasRequiredKey(n, systemColourShape) {
		return readSystemColour(n)
	}
	s := iosColourShape
	if p == android {
		s = androidColourShape
	}
	f, err := parseFields(n, s)
	if err != nil {
		return nil, err
	}
	var c colourValue
	if c.light, c.dark, err = parseLightDark(f); err != nil {
		return nil, err
	}
	if n := f["contrast"]; n != nil {
		pair, err := parseFields(n, contrastShape)
		if err != nil {
			return nil, fmt.Errorf("contrast: %w", err)
		}
		var both [2]rgbaValue
		if both[0], both[1], err = parseLightDark(pair); err != nil {
			return nil, fmt.Errorf("contrast: %w", err)
		}
		c.contrast = &both
	}
	if n := f["resource"]; n != nil {
		if c.resource, err = readResource(n); err != nil {
			return nil, fmt.Errorf("resource: %w", err)
		}
	}
	return c, nil
}

// readSystemColour reads an iOS system colour, which stands alone: it adapts to the appearance and to Increase
// Contrast by itself, so a value beside it would reach no output.
func readSystemColour(n *yaml.Node) (any, error) {
	for _, key := range listKeys(n) {
		if !slices.Contains(systemColourShape.listKeys(), key) {
			return nil, fmt.Errorf("%s reaches no output beside a system colour, which adapts to the appearance and to "+
				"Increase Contrast by itself", key)
		}
	}
	f, err := parseFields(n, systemColourShape)
	if err != nil {
		return nil, err
	}
	system, err := parseChoice(f["system"], "a system colour", iosSystemColours)
	return colourValue{system: system}, err
}

// readResource reads the appearances Android's XML takes a colour in, each once.
func readResource(n *yaml.Node) (resource [2]bool, err error) {
	if n.Kind != yaml.SequenceNode || len(n.Content) == 0 {
		return resource, fmt.Errorf("%s names no appearance: write [light], [dark] or [light, dark]", describeFound(n))
	}
	for _, item := range n.Content {
		look, err := parseChoice(resolveAlias(item), "an appearance", shapeAppearances)
		if err != nil {
			return resource, err
		}
		i := slices.Index(shapeAppearances, look)
		if resource[i] {
			return resource, fmt.Errorf("%s is written twice", look)
		}
		resource[i] = true
	}
	return resource, nil
}

func parseLightDark(f map[string]*yaml.Node) (light, dark rgbaValue, err error) {
	if light, err = readRGBA(f["light"]); err != nil {
		return light, dark, fmt.Errorf("light: %w", err)
	}
	if dark, err = readRGBA(f["dark"]); err != nil {
		return light, dark, fmt.Errorf("dark: %w", err)
	}
	return light, dark, nil
}

var hexPattern = regexp.MustCompile(`^#[0-9A-F]{6}$`)

// readRGBA reads a colour value: a grey level, "#RRGGBB", or either with an opacity, [value, alpha].
func readRGBA(n *yaml.Node) (rgbaValue, error) {
	alpha := 1.0
	if n.Kind == yaml.SequenceNode {
		if len(n.Content) != 2 {
			return rgbaValue{}, errors.New("an opacity is written [colour, alpha]")
		}
		a, err := parseNumber(resolveAlias(n.Content[1]))
		if err != nil || a < 0 || a > 1 {
			return rgbaValue{}, fmt.Errorf("alpha %s is not from 0 to 1", describeFound(resolveAlias(n.Content[1])))
		}
		alpha, n = a, resolveAlias(n.Content[0])
	}
	switch {
	case n.Kind == yaml.ScalarNode && n.Tag == "!!int":
		level, err := strconv.Atoi(n.Value)
		if err != nil || level < 0 || level > 255 {
			return rgbaValue{}, fmt.Errorf("grey level %s is not from 0 to 255", n.Value)
		}
		return rgbaValue{uint8(level), uint8(level), uint8(level), alpha}, nil
	case n.Kind == yaml.ScalarNode && hexPattern.MatchString(n.Value):
		v, _ := strconv.ParseUint(n.Value[1:], 16, 32) // six hex digits, as hexPattern matched
		return rgbaValue{uint8(v >> 16), uint8(v >> 8), uint8(v), alpha}, nil
	}
	return rgbaValue{}, fmt.Errorf("%s is not a grey level or #RRGGBB in capitals", describeFound(n))
}

// The iOS text styles and weights SwiftUI names, and Android's; each list of weights runs from the lightest.
var (
	iosStyles = []string{"largeTitle", "title", "title2", "title3", "headline", "subheadline", "body", "callout",
		"footnote", "caption", "caption2"}
	iosWeights     = []string{"ultraLight", "thin", "light", "regular", "medium", "semibold", "bold", "heavy", "black"}
	androidBreaks  = []string{"paragraph", "heading"}
	androidWeights = []string{"100", "200", "300", "400", "500", "600", "700", "800", "900"}
)

// ListIOSTextStyleValues returns the iOS text styles a type role may take: DesignSystem's to draw, and a feature
// module's never.
func ListIOSTextStyleValues() []string { return slices.Clone(iosStyles) }

func readTypeValue(n *yaml.Node, p platform) (any, error) {
	if p == android {
		return readAndroidType(n)
	}
	f, err := parseFields(n, iosRoleShape)
	if err != nil {
		return nil, err
	}
	var t iosTypeValue
	switch {
	case f["style"] != nil && f["size"] != nil:
		return nil, errors.New("style reaches no output beside a fixed size: write one of them")
	case f["size"] != nil:
		t.size, err = parsePositive(f["size"])
	case f["style"] != nil:
		t.style, err = parseChoice(f["style"], "an iOS text style", iosStyles)
	default:
		err = errors.New("style or size is missing")
	}
	if err != nil {
		return nil, err
	}
	if t.weight, err = parseChoice(f["weight"], "a weight", iosWeights); err != nil {
		return nil, err
	}
	if t.strong, err = parseChoice(f["strong"], "a weight", iosWeights); err != nil {
		return nil, err
	}
	return t, checkEmphasis(slices.Index(iosWeights, t.weight), slices.Index(iosWeights, t.strong), t.weight, t.strong)
}

func readAndroidType(n *yaml.Node) (any, error) {
	f, err := parseFields(n, androidRoleShape)
	if err != nil {
		return nil, err
	}
	var t androidTypeValue
	if t.size, err = parsePositive(f["size"]); err != nil {
		return nil, err
	}
	if t.leading, err = parsePositive(f["leading"]); err != nil {
		return nil, err
	}
	if t.tracking, err = parseNumber(f["tracking"]); err != nil {
		return nil, err
	}
	if t.weight, err = parseWeight(f["weight"]); err != nil {
		return nil, err
	}
	if t.strong, err = parseWeight(f["strong"]); err != nil {
		return nil, err
	}
	if t.lineBreak, err = parseChoice(f["break"], "a line break", androidBreaks); err != nil {
		return nil, err
	}
	return t, checkEmphasis(t.weight, t.strong, f["weight"].Value, f["strong"].Value)
}

// checkEmphasis fails on a strong weight lighter than the role's own: strong is the role's emphasis, as heavy or
// heavier.
func checkEmphasis(weight, strong int, weightName, strongName string) error {
	if strong < weight {
		return fmt.Errorf("strong %s is lighter than weight %s: strong is the role's emphasis", strongName, weightName)
	}
	return nil
}

func parseWeight(n *yaml.Node) (int, error) {
	w, err := parseChoice(n, "a weight", androidWeights)
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(w)
}

func readLengthValue(n *yaml.Node, _ platform) (any, error) {
	v, err := parseNumber(n)
	if err == nil && v < 0 {
		err = fmt.Errorf("%s is below 0", n.Value)
	}
	return lengthValue(v), err
}

func readCountValue(n *yaml.Node, _ platform) (any, error) {
	if n.Kind != yaml.ScalarNode || n.Tag != "!!int" {
		return nil, fmt.Errorf("%s is not a whole number", describeFound(n))
	}
	v, err := strconv.Atoi(n.Value)
	if err == nil && v <= 0 {
		err = fmt.Errorf("%s is not above 0", n.Value)
	}
	return countValue(v), err
}

func readShareValue(n *yaml.Node, _ platform) (any, error) {
	v, err := parsePositive(n)
	if err == nil && v > 1 {
		err = fmt.Errorf("%s is above 1: a share is a part of a whole", n.Value)
	}
	return shareValue(v), err
}

// readMotionValue reads a pause where the mapping names its milliseconds, and a spring otherwise.
func readMotionValue(n *yaml.Node, p platform) (any, error) {
	if hasRequiredKey(n, pauseShape) {
		return readPauseValue(n)
	}
	return readSpringValue(n, p)
}

func readPauseValue(n *yaml.Node) (any, error) {
	f, err := parseFields(n, pauseShape)
	if err != nil {
		return nil, err
	}
	v, err := readCountValue(f["milliseconds"], ios)
	if err != nil {
		return nil, err
	}
	return pauseValue(v.(countValue)), nil
}

func readSpringValue(n *yaml.Node, _ platform) (any, error) {
	f, err := parseFields(n, springShape)
	if err != nil {
		return nil, err
	}
	var s springValue
	if s.dampingRatio, err = parsePositive(f["dampingRatio"]); err != nil {
		return nil, err
	}
	if s.stiffness, err = parsePositive(f["stiffness"]); err != nil {
		return nil, err
	}
	return s, nil
}
