package main

import (
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

// TestSpaceColourNamesMustMatch shows the generator failing on a Space colour only the schema or only the tokens name.
func TestSpaceColourNamesMustMatch(t *testing.T) {
	const blue = "      blue:\n        fill: {light: 0, dark: 0}\n        ink: {light: 0, dark: 0}\n"
	const amber = "      amber:\n        fill: {light: 0, dark: 0}\n        ink: {light: 0, dark: 0}\n"
	for _, test := range []struct {
		name, extraToken, extraEnum, want string
	}{
		{name: "blue covers unset"},
		{name: "only in tokens", extraToken: amber, want: `color.content.space.amber: "amber" is not a SpaceColor`},
		{name: "only in schema", extraEnum: "  SPACE_COLOR_AMBER = 2;\n", want: `color.content.space: SpaceColor "amber" has no token`},
	} {
		t.Run(test.name, func(t *testing.T) {
			root := t.TempDir()
			fixture.Write(t, root, map[string]string{
				"buf.yaml": "version: v2\nmodules:\n  - path: schema\n",
				"schema/api/v1/space.proto": "syntax = \"proto3\";\npackage api.v1;\nenum SpaceColor {\n" +
					"  SPACE_COLOR_UNSPECIFIED = 0;\n  SPACE_COLOR_BLUE = 1;\n" + test.extraEnum + "}\n",
				tokenFiles[0].source: "color:\n  content:\n    space:\n" + blue + test.extraToken,
				tokenFiles[1].source: "space:\n  x0: 0\n",
			})
			t.Chdir(root)
			err := generateTokens(t.TempDir())
			switch {
			case test.want == "" && err != nil:
				t.Fatalf("generateTokens() = %v, want nil", err)
			case test.want != "" && (err == nil || !strings.Contains(err.Error(), test.want)):
				t.Fatalf("generateTokens() = %v, want it to contain %q", err, test.want)
			}
		})
	}
}
