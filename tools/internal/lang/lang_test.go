package lang_test

import (
	"maps"
	"testing"

	"telephone.computer/tools/internal/lang"
)

// A comment's lines come out behind the marker as written: the one space after the marker dropped, a list's indent
// kept, a blank line kept as the bare marker, and no line ending in a space.
func TestDocKeepsTheCommentsShape(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ text, indent, prefix, want string }{
		"a protobuf comment":   {" The chats.\n", "    ", "///", "    /// The chats.\n"},
		"a comment's list":     {" Kinds:\n   - text;\n   - media.\n", "", "//", "// Kinds:\n//   - text;\n//   - media.\n"},
		"a blank line":         {" One.\n\n Two.\n", "", "//", "// One.\n//\n// Two.\n"},
		"a trailing space":     {" Ends here.  \n", "", "//", "// Ends here.\n"},
		"text with no space":   {"Plain text.", "", "//", "// Plain text.\n"},
		"a comment of nothing": {" \n\n", "", "//", ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := lang.FormatDoc(tc.text, tc.indent, tc.prefix); got != tc.want {
				t.Errorf("FormatDoc(%q) = %q, want %q", tc.text, got, tc.want)
			}
		})
	}
}

// A camel-case name splits into words at each capital after the first letter, in lower case, whichever case it starts
// in.
func TestSnakeSplitsAtEachCapital(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]string{
		"surfaceScreenBase": "surface_screen_base", "ChatKind": "chat_kind", "x0_5": "x0_5", "page": "page",
	} {
		if got := lang.FormatSnake(name); got != want {
			t.Errorf("FormatSnake(%s) = %s, want %s", name, got, want)
		}
	}
}

// A Kotlin file goes in a folder per part of its package, and a keyword of either language is known as one.
func TestKotlinPathAndKeywords(t *testing.T) {
	t.Parallel()
	if got := lang.FormatKotlinPath("computer.telephone.design.system", "Tokens.kt"); got !=
		"kotlin/computer/telephone/design/system/Tokens.kt" {
		t.Errorf("FormatKotlinPath = %s", got)
	}
	if !lang.IsSwiftKeyword("default") || lang.IsSwiftKeyword("fun") || !lang.IsKotlinKeyword("fun") ||
		lang.IsKotlinKeyword("default") {
		t.Error("default is Swift's keyword and fun is Kotlin's, and neither is the other's")
	}
}

// A list of words, split at any white space, makes a set of exactly those words.
func TestSplitWordSetHoldsEachWordOfTheList(t *testing.T) {
	t.Parallel()
	want := map[string]bool{"description": true, "debugDescription": true}
	if got := lang.SplitWordSet(" description\n\tdebugDescription  "); !maps.Equal(got, want) {
		t.Errorf("SplitWordSet = %v, want %v", got, want)
	}
}
