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

// The values a token may hold, and how each is read from its node. A reader fails with what is wrong, and walk adds
// where. Every field a reader takes reaches an output; one that would reach none is refused.

// rgba is a colour: red, green and blue from 0 to 255, at an opacity from 0 to 1.
type rgba struct {
	r, g, b uint8
	a       float64
}

// colour is a colour token on one platform: its light and dark values; on iOS, the values Increase Contrast draws, or
// instead the system colour it is; and on Android, the appearances Android's XML takes it in as a resource.
type colour struct {
	light, dark rgba
	contrast    *[2]rgba
	system      string
	resource    [2]bool // light, dark
}

// iosType is a type role on iOS: a system text style, or a fixed size when size is set, and its weights.
type iosType struct {
	style, weight, strong string
	size                  float64
}

// androidType is a type role on Android: Material's scale in sp, its weights, and how its lines break.
type androidType struct {
	size, leading, tracking float64
	weight, strong          int
	lineBreak               string
}

// spring is a spring for a mass of 1.
type spring struct{ dampingRatio, stiffness float64 }

// length is points on iOS and dp on Android.
type length float64

// count is how many of a thing a component draws, as the lines a field grows to: a whole number above 0.
type count int

// share is a part of a whole, as an avatar's initials are of its size: above 0, and at most 1.
type share float64

// fields reads a mapping's keys: the shape's required ones must be there, and every key must be one of the shape's.
func fields(n *yaml.Node, s shape) (map[string]*yaml.Node, error) {
	names := s.keys()
	if n.Kind != yaml.MappingNode {
		return nil, fmt.Errorf("found %s, where a mapping of %s goes", found(n), strings.Join(names, ", "))
	}
	all, err := entries(n)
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

// holds reports whether a node is a mapping with any of the shape's required keys.
func holds(n *yaml.Node, s shape) bool {
	return n.Kind == yaml.MappingNode && slices.ContainsFunc(keys(n), func(key string) bool {
		return slices.Contains(s.required, key)
	})
}

func number(n *yaml.Node) (float64, error) {
	if n.Kind != yaml.ScalarNode || (n.Tag != "!!int" && n.Tag != "!!float") {
		return 0, fmt.Errorf("%s is not a number", found(n))
	}
	return strconv.ParseFloat(n.Value, 64)
}

func positive(n *yaml.Node) (float64, error) {
	v, err := number(n)
	if err == nil && v <= 0 {
		err = fmt.Errorf("%s is not above 0", n.Value)
	}
	return v, err
}

func oneOf(n *yaml.Node, what string, values []string) (string, error) {
	if n.Kind != yaml.ScalarNode || !slices.Contains(values, n.Value) {
		return "", fmt.Errorf("%s is not %s: one of %s", found(n), what, strings.Join(values, ", "))
	}
	return n.Value, nil
}

// iosSystemColours are the UIKit colours a token may be, by their names in UIColor: the label, fill, background and
// separator colours, which adapt to the appearance and to Increase Contrast by themselves.
var iosSystemColours = []string{"label", "secondaryLabel", "tertiaryLabel", "quaternaryLabel", "placeholderText",
	"systemFill", "secondarySystemFill", "tertiarySystemFill", "quaternarySystemFill", "systemBackground",
	"secondarySystemBackground", "tertiarySystemBackground", "systemGroupedBackground",
	"secondarySystemGroupedBackground", "tertiarySystemGroupedBackground", "separator", "opaqueSeparator"}

// IOSSystemColours are the UIKit colours a colour token may be on iOS: DesignSystem's to draw, and a feature module's
// never.
func IOSSystemColours() []string { return slices.Clone(iosSystemColours) }

func readColour(n *yaml.Node, p platform) (any, error) {
	if p == ios && holds(n, systemColourShape) {
		return readSystemColour(n)
	}
	s := iosColourShape
	if p == android {
		s = androidColourShape
	}
	f, err := fields(n, s)
	if err != nil {
		return nil, err
	}
	var c colour
	if c.light, c.dark, err = lightDark(f); err != nil {
		return nil, err
	}
	if n := f["contrast"]; n != nil {
		pair, err := fields(n, contrastShape)
		if err != nil {
			return nil, fmt.Errorf("contrast: %w", err)
		}
		var both [2]rgba
		if both[0], both[1], err = lightDark(pair); err != nil {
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
	for _, key := range keys(n) {
		if !slices.Contains(systemColourShape.keys(), key) {
			return nil, fmt.Errorf("%s reaches no output beside a system colour, which adapts to the appearance and to "+
				"Increase Contrast by itself", key)
		}
	}
	f, err := fields(n, systemColourShape)
	if err != nil {
		return nil, err
	}
	system, err := oneOf(f["system"], "a system colour", iosSystemColours)
	return colour{system: system}, err
}

// readResource reads the appearances Android's XML takes a colour in, each once.
func readResource(n *yaml.Node) (resource [2]bool, err error) {
	if n.Kind != yaml.SequenceNode || len(n.Content) == 0 {
		return resource, fmt.Errorf("%s names no appearance: write [light], [dark] or [light, dark]", found(n))
	}
	for _, item := range n.Content {
		look, err := oneOf(resolve(item), "an appearance", appearances)
		if err != nil {
			return resource, err
		}
		i := slices.Index(appearances, look)
		if resource[i] {
			return resource, fmt.Errorf("%s is written twice", look)
		}
		resource[i] = true
	}
	return resource, nil
}

func lightDark(f map[string]*yaml.Node) (light, dark rgba, err error) {
	if light, err = readRGBA(f["light"]); err != nil {
		return light, dark, fmt.Errorf("light: %w", err)
	}
	if dark, err = readRGBA(f["dark"]); err != nil {
		return light, dark, fmt.Errorf("dark: %w", err)
	}
	return light, dark, nil
}

var hex = regexp.MustCompile(`^#[0-9A-F]{6}$`)

// readRGBA reads a colour value: a grey level, "#RRGGBB", or either with an opacity, [value, alpha].
func readRGBA(n *yaml.Node) (rgba, error) {
	alpha := 1.0
	if n.Kind == yaml.SequenceNode {
		if len(n.Content) != 2 {
			return rgba{}, errors.New("an opacity is written [colour, alpha]")
		}
		a, err := number(resolve(n.Content[1]))
		if err != nil || a < 0 || a > 1 {
			return rgba{}, fmt.Errorf("alpha %s is not from 0 to 1", found(resolve(n.Content[1])))
		}
		alpha, n = a, resolve(n.Content[0])
	}
	switch {
	case n.Kind == yaml.ScalarNode && n.Tag == "!!int":
		level, err := strconv.Atoi(n.Value)
		if err != nil || level < 0 || level > 255 {
			return rgba{}, fmt.Errorf("grey level %s is not from 0 to 255", n.Value)
		}
		return rgba{uint8(level), uint8(level), uint8(level), alpha}, nil
	case n.Kind == yaml.ScalarNode && hex.MatchString(n.Value):
		v, _ := strconv.ParseUint(n.Value[1:], 16, 32) // six hex digits, as hex matched
		return rgba{uint8(v >> 16), uint8(v >> 8), uint8(v), alpha}, nil
	}
	return rgba{}, fmt.Errorf("%s is not a grey level or #RRGGBB in capitals", found(n))
}

// The iOS text styles and weights SwiftUI names, and Android's; each list of weights runs from the lightest.
var (
	iosStyles = []string{"largeTitle", "title", "title2", "title3", "headline", "subheadline", "body", "callout",
		"footnote", "caption", "caption2"}
	iosWeights     = []string{"ultraLight", "thin", "light", "regular", "medium", "semibold", "bold", "heavy", "black"}
	androidBreaks  = []string{"paragraph", "heading"}
	androidWeights = []string{"100", "200", "300", "400", "500", "600", "700", "800", "900"}
)

// IOSTextStyles are the iOS text styles a type role may take: DesignSystem's to draw, and a feature module's never.
func IOSTextStyles() []string { return slices.Clone(iosStyles) }

func readType(n *yaml.Node, p platform) (any, error) {
	if p == android {
		return readAndroidType(n)
	}
	f, err := fields(n, iosRoleShape)
	if err != nil {
		return nil, err
	}
	var t iosType
	switch {
	case f["style"] != nil && f["size"] != nil:
		return nil, errors.New("style reaches no output beside a fixed size: write one of them")
	case f["size"] != nil:
		t.size, err = positive(f["size"])
	case f["style"] != nil:
		t.style, err = oneOf(f["style"], "an iOS text style", iosStyles)
	default:
		err = errors.New("style or size is missing")
	}
	if err != nil {
		return nil, err
	}
	if t.weight, err = oneOf(f["weight"], "a weight", iosWeights); err != nil {
		return nil, err
	}
	if t.strong, err = oneOf(f["strong"], "a weight", iosWeights); err != nil {
		return nil, err
	}
	return t, emphasis(slices.Index(iosWeights, t.weight), slices.Index(iosWeights, t.strong), t.weight, t.strong)
}

func readAndroidType(n *yaml.Node) (any, error) {
	f, err := fields(n, androidRoleShape)
	if err != nil {
		return nil, err
	}
	var t androidType
	if t.size, err = positive(f["size"]); err != nil {
		return nil, err
	}
	if t.leading, err = positive(f["leading"]); err != nil {
		return nil, err
	}
	if t.tracking, err = number(f["tracking"]); err != nil {
		return nil, err
	}
	if t.weight, err = weight(f["weight"]); err != nil {
		return nil, err
	}
	if t.strong, err = weight(f["strong"]); err != nil {
		return nil, err
	}
	if t.lineBreak, err = oneOf(f["break"], "a line break", androidBreaks); err != nil {
		return nil, err
	}
	return t, emphasis(t.weight, t.strong, f["weight"].Value, f["strong"].Value)
}

// emphasis fails on a strong weight lighter than the role's own: strong is the role's emphasis, as heavy or heavier.
func emphasis(weight, strong int, weightName, strongName string) error {
	if strong < weight {
		return fmt.Errorf("strong %s is lighter than weight %s: strong is the role's emphasis", strongName, weightName)
	}
	return nil
}

func weight(n *yaml.Node) (int, error) {
	w, err := oneOf(n, "a weight", androidWeights)
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(w)
}

func readLength(n *yaml.Node, _ platform) (any, error) {
	v, err := number(n)
	if err == nil && v < 0 {
		err = fmt.Errorf("%s is below 0", n.Value)
	}
	return length(v), err
}

func readCount(n *yaml.Node, _ platform) (any, error) {
	if n.Kind != yaml.ScalarNode || n.Tag != "!!int" {
		return nil, fmt.Errorf("%s is not a whole number", found(n))
	}
	v, err := strconv.Atoi(n.Value)
	if err == nil && v <= 0 {
		err = fmt.Errorf("%s is not above 0", n.Value)
	}
	return count(v), err
}

func readShare(n *yaml.Node, _ platform) (any, error) {
	v, err := positive(n)
	if err == nil && v > 1 {
		err = fmt.Errorf("%s is above 1: a share is a part of a whole", n.Value)
	}
	return share(v), err
}

func readSpring(n *yaml.Node, _ platform) (any, error) {
	f, err := fields(n, springShape)
	if err != nil {
		return nil, err
	}
	var s spring
	if s.dampingRatio, err = positive(f["dampingRatio"]); err != nil {
		return nil, err
	}
	if s.stiffness, err = positive(f["stiffness"]); err != nil {
		return nil, err
	}
	return s, nil
}
