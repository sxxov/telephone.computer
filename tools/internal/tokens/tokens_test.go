package tokens_test

import (
	"fmt"
	"strings"
	"testing"

	"telephone.computer/tools/internal/tokens"
)

var out = tokens.Out{Swift: "ios", Android: "android", Package: "computer.telephone.design.system"}

// checkRefused returns nil when generating src fails with an error that contains want.
func checkRefused(src, want string) error {
	_, err := tokens.Generate("t.yaml", []byte(src), out)
	if err == nil || !strings.Contains(err.Error(), want) {
		return fmt.Errorf("err = %v, want it to contain %q", err, want)
	}
	return nil
}

func runCases(t *testing.T, cases map[string]struct{ src, want string }) {
	t.Helper()
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if err := checkRefused(tc.src, tc.want); err != nil {
				t.Error(err)
			}
		})
	}
}

// A file whose shape the tokens file does not document fails generation, naming the token, its line and what is
// wrong: a family, a name or a platform it does not know, a key written twice, a group of nothing, a colour outside a
// group, a second document.
func TestTokensRefusedNamingTheToken(t *testing.T) {
	t.Parallel()
	runCases(t, map[string]struct{ src, want string }{
		"an unknown family": {
			"colour: {}", "t.yaml:1: colour: no such family: the families are color, count, layout, motion, radius, share, size, space, typography",
		},
		"a family written twice":   {"space:\n  x1: 4\nspace:\n  x2: 8", "t.yaml:1: space is written twice, on lines 1 and 3"},
		"a token written twice":    {"space:\n  x1: 4\n  x1: 5", "t.yaml:2: space: x1 is written twice, on lines 2 and 3"},
		"a platform written twice": {"space:\n  x1: {ios: 4, ios: 5}", "t.yaml:2: space.x1: ios is written twice"},
		"a field written twice": {
			"color:\n  surface:\n    page: {light: 0, light: 1, dark: 0}", "t.yaml:3: color.surface.page: light is written twice",
		},
		"a misspelt platform": {
			"space:\n  x1: {ios: 4, andriod: 5}", "t.yaml:2: space.x1: andriod is not a platform: a value per platform is keyed",
		},
		"a platform as a name":     {"space:\n  ios: 4", "t.yaml:2: space.ios: ios is a platform, not a token's name"},
		"a field as a name":        {"color:\n  light: {light: 0, dark: 0}", "t.yaml:2: color.light: light is a field of a colour"},
		"a spring field as a name": {"motion:\n  stiffness: 400", "motion.stiffness: stiffness is a field of a spring or a pause"},
		"a Swift keyword":          {"space:\n  default: 4", "t.yaml:2: space.default: default is a Swift keyword"},
		"a Kotlin keyword":         {"layout:\n  fun: 4", "t.yaml:2: layout.fun: fun is a Kotlin keyword"},
		"a name that is not an identifier": {
			"space:\n  1x: 4", "t.yaml:2: space.1x: a name is letters, digits and underscores",
		},
		"two paths with one name": {
			"layout:\n  rowGap: 4\n  row:\n    gap: 8", "t.yaml: layout: two tokens are named rowGap: rename one",
		},
		"a role named as another's strong variant": {
			"typography:\n  body:\n    ios: {style: body, weight: regular, strong: bold}\n" +
				"  bodyStrong:\n    ios: {style: body, weight: bold, strong: bold}",
			"t.yaml: typography: two tokens are named bodyStrong",
		},
		"two colours with one resource": {
			"color:\n  a:\n    bC: {android: {light: 0, dark: 0, resource: [light]}}\n" +
				"    b_c: {android: {light: 0, dark: 0, resource: [light]}}",
			"t.yaml: color: two tokens are named a_b_c_light",
		},
		"an empty group":     {"layout:\n  row: {}", "t.yaml:2: layout.row: an empty group"},
		"a length as a list": {"space:\n  x1: [4]", "t.yaml:2: space.x1: found a list, where a length"},
		"a type role not split by platform": {
			"typography:\n  body: {size: 16}", "t.yaml:2: typography.body: a type role is written per platform",
		},
		"a colour outside a group": {
			"color:\n  red: {light: \"#FF0000\", dark: \"#FF0000\"}", "t.yaml:2: color.red: a colour sits in a group",
		},
		"a second document": {"space:\n  x1: 4\n---\nlayout:\n  gap: 8", "t.yaml:3: a second document"},
	})
}

// A colour the tokens file does not document, or one with a value that would reach no output, fails generation the
// same way.
func TestColoursRefusedNamingTheToken(t *testing.T) {
	t.Parallel()
	runCases(t, map[string]struct{ src, want string }{
		"a colour with no light": {"color:\n  a:\n    page: {dark: 0}", "t.yaml:3: color.a.page: light is missing"},
		"a colour with no dark":  {"color:\n  a:\n    page: {light: 242}", "t.yaml:3: color.a.page: dark is missing"},
		"a grey past white":      {"color:\n  a:\n    page: {light: 256, dark: 0}", "light: grey level 256 is not from 0 to"},
		"a hue in lower case":    {"color:\n  a:\n    red: {light: \"#b22922\", dark: 0}", `"#b22922" is not a grey level`},
		"a mapping for a grey":   {"color:\n  a:\n    page: {light: {grey: 1}, dark: 0}", "light: a mapping is not a grey"},
		"an opacity past 1":      {"color:\n  a:\n    scrim: {light: [0, 1.5], dark: 0}", `alpha "1.5" is not from 0 to 1`},
		"a field colours do not have": {
			"color:\n  a:\n    page: {light: 0, dark: 0, tint: 1}", "tint is not a field here: the fields are light, dark, contrast",
		},
		"Increase Contrast on both platforms": {
			"color:\n  text:\n    label: {light: 0, dark: 255, contrast: {light: 0, dark: 255}}",
			"t.yaml:3: color.text.label: contrast is iOS's alone: write it under ios",
		},
		"a system colour on Android": {
			"color:\n  text:\n    label:\n      android: {system: label}", "t.yaml:4: color.text.label: android: system is iOS's",
		},
		"a system colour UIKit lacks": {
			"color:\n  text:\n    label:\n      ios: {system: lable}", `ios: "lable" is not a system colour: one of label,`,
		},
		"values beside a system colour": {
			"color:\n  text:\n    label:\n      ios: {system: label, light: 0, dark: 255}",
			"ios: light reaches no output beside a system colour",
		},
		"Increase Contrast beside a system colour": {
			"color:\n  text:\n    label:\n      ios: {system: label, contrast: {light: 0, dark: 0}}",
			"ios: contrast reaches no output beside a system colour",
		},
		"a resource on iOS": {
			"color:\n  a:\n    page:\n      ios: {light: 0, dark: 0, resource: [light]}",
			"t.yaml:4: color.a.page: ios: resource is Android's alone: write it under android",
		},
		"a resource with no appearance": {
			"color:\n  a:\n    page:\n      android: {light: 0, dark: 0, resource: true}",
			`android: resource: "true" names no appearance: write [light], [dark] or [light, dark]`,
		},
		"a resource in an appearance colours lack": {
			"color:\n  a:\n    page:\n      android: {light: 0, dark: 0, resource: [dim]}",
			`android: resource: "dim" is not an appearance: one of light, dark`,
		},
		"a resource's appearance written twice": {
			"color:\n  a:\n    page:\n      android: {light: 0, dark: 0, resource: [light, light]}",
			"android: resource: light is written twice",
		},
	})
}

// A mapping whose every value is a mapping is a group, and any other mapping is a colour, whatever its keys: a group
// whose tokens are named as a colour's fields, and a colour whose every field is misspelt, are each refused at the
// right path, and a group holding a scalar is refused as a colour.
func TestGroupsToldFromColoursByTheirValues(t *testing.T) {
	t.Parallel()
	runCases(t, map[string]struct{ src, want string }{
		"a token named as a field": {
			"color:\n  wash:\n    light: {light: 0, dark: 0}\n    heavy: {light: 0, dark: 0}",
			"t.yaml:3: color.wash.light: light is a field of a colour",
		},
		"a token beside one named as a field": {
			"color:\n  status:\n    wash:\n      heavy: {light: 0}\n      light: {light: 0, dark: 0}",
			"t.yaml:4: color.status.wash.heavy: dark is missing",
		},
		"a colour with every field misspelt": {
			"color:\n  a:\n    page: {lite: 0, drak: 0}",
			"t.yaml:3: color.a.page: lite is not a field here: the fields are light, dark, contrast",
		},
		"a group holding a scalar": {
			"color:\n  text:\n    primary: {light: 0, dark: 0}\n    secondary: 128",
			"t.yaml:2: color.text: a colour sits in a group",
		},
	})
}

// A type role, length, count, share, spring or pause the tokens file does not document, or one with a value that would reach
// no output, fails generation the same way.
func TestTokenValuesRefusedNamingTheToken(t *testing.T) {
	t.Parallel()
	runCases(t, map[string]struct{ src, want string }{
		"an iOS text style SwiftUI lacks": {
			"typography:\n  body:\n    ios: {style: huge, weight: regular, strong: bold}",
			`t.yaml:3: typography.body: ios: "huge" is not an iOS text style`,
		},
		"a text style beside a fixed size": {
			"typography:\n  display:\n    ios: {style: largeTitle, size: 60, weight: bold, strong: bold}",
			"ios: style reaches no output beside a fixed size",
		},
		"an iOS role with no style or size": {
			"typography:\n  body:\n    ios: {weight: regular, strong: bold}", "ios: style or size is missing",
		},
		"an iOS style on Android": {
			"typography:\n  body:\n    android: {style: body, size: 16, leading: 24, weight: 400, strong: 500}",
			"t.yaml:3: typography.body: android: style is iOS's alone: write it under ios",
		},
		"an iOS strong weight lighter than its base": {
			"typography:\n  body:\n    ios: {style: body, weight: bold, strong: regular}",
			"ios: strong regular is lighter than weight bold: strong is the role's emphasis",
		},
		"an Android strong weight lighter than its base": {
			"typography:\n  body:\n    android: {size: 16, leading: 24, weight: 500, strong: 400, tracking: 0, break: paragraph}",
			"android: strong 400 is lighter than weight 500",
		},
		"an Android weight between steps": {
			"typography:\n  body:\n    android: {size: 16, leading: 24, weight: 450, strong: 500, tracking: 0, break: paragraph}",
			`"450" is not a weight`,
		},
		"a length that is not a number": {"space:\n  x1: four", `t.yaml:2: space.x1: "four" is not a number`},
		"a length of nothing":           {"space:\n  x1:", "t.yaml:2: space.x1: nothing is not a number"},
		"a negative length":             {"space:\n  x1: -4", "t.yaml:2: space.x1: -4 is below 0"},
		"a spring with no stiffness":    {"motion:\n  fast: {dampingRatio: 0.6, stiffness: 0}", "0 is not above 0"},
		"a pause of no time":            {"motion:\n  askPause: {milliseconds: 0}", "t.yaml:2: motion.askPause: 0 is not above 0"},
		"a pause in part of a millisecond": {
			"motion:\n  askPause: {milliseconds: 0.5}", `t.yaml:2: motion.askPause: "0.5" is not a whole number`,
		},
		"a pause with a spring's field": {
			"motion:\n  askPause: {milliseconds: 600, stiffness: 400}",
			"t.yaml:2: motion.askPause: stiffness is not a field here: the fields are milliseconds",
		},
		"a count that is not whole": {"count:\n  lines: 2.5", `t.yaml:2: count.lines: "2.5" is not a whole number`},
		"a count of none":           {"count:\n  lines: 0", "t.yaml:2: count.lines: 0 is not above 0"},
		"a share of none":           {"share:\n  initials: 0", "t.yaml:2: share.initials: 0 is not above 0"},
		"a share past the whole":    {"share:\n  initials: 1.5", "share.initials: 1.5 is above 1: a share is a part of a whole"},
	})
}
