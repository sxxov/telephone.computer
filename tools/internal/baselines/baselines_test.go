package baselines_test

import (
	"go/parser"
	"go/token"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/baselines"
)

func makeKey(rule, file, scope string) baselines.Key {
	return baselines.Key{Rule: rule, File: file, Scope: scope}
}

func makeFinding(k baselines.Key) baselines.Finding {
	return baselines.Finding{Key: k, Pos: k.File + ":1:1"}
}

// A repeat is the same rule's message at the same position; a different rule or message there is another finding.
func TestUnique(t *testing.T) {
	t.Parallel()
	a := baselines.Finding{Key: makeKey("sizes", "a.go", "F"), Pos: "a.go:1:1", Message: "m"}
	otherRule, otherMessage, otherPos := a, a, a
	otherRule.Rule, otherMessage.Message, otherPos.Pos = "catchall", "n", "a.go:2:1"
	got := baselines.MergeDuplicates([]baselines.Finding{a, otherRule, a, otherMessage, otherPos, otherRule})
	if want := []baselines.Finding{a, otherRule, otherMessage, otherPos}; !slices.Equal(got, want) {
		t.Fatalf("MergeDuplicates = %v, want %v", got, want)
	}
}

func TestParseAndFormat(t *testing.T) {
	text := "# header\n\nrules: sizes networks\n2 networks shared/canon/canon.go#CanonicalID\n1 sizes core/a.go#\n"
	file, err := baselines.Parse(strings.NewReader(text))
	if err != nil {
		t.Fatal(err)
	}
	want := []baselines.Entry{
		{Key: makeKey("networks", "shared/canon/canon.go", "CanonicalID"), Count: 2},
		{Key: makeKey("sizes", "core/a.go", ""), Count: 1},
	}
	if !slices.Equal(file.Entries, want) || !slices.Equal(file.Rules, []string{"sizes", "networks"}) {
		t.Fatalf("Parse = %v, want rules [sizes networks] and %v", file, want)
	}
	var out strings.Builder
	if err := baselines.Format(&out, "header", file); err != nil {
		t.Fatal(err)
	}
	formatted := "# header\nrules: networks sizes\n1 sizes core/a.go#\n2 networks shared/canon/canon.go#CanonicalID\n"
	if out.String() != formatted {
		t.Fatalf("Format = %q, want %q", out.String(), formatted)
	}
}

func TestParseRejects(t *testing.T) {
	for _, text := range []string{
		"rules: rule\n0 rule a.go#F",                // a zero count is no entry
		"rules: rule\nx rule a.go#F",                // not a count
		"rules: rule\n1 rule a.go",                  // no declaration part
		"rules: rule\n1 rule",                       // no file
		"rules: rule\n1 rule a.go#F\n1 rule a.go#F", // listed twice
		"1 rule a.go#F",                             // a rule the rules line does not name
	} {
		if _, err := baselines.Parse(strings.NewReader(text)); err == nil {
			t.Errorf("Parse(%q) succeeded, want an error", text)
		}
	}
}

func TestCompare(t *testing.T) {
	a, b, c := makeKey("r", "a.go", "F"), makeKey("r", "b.go", "G"), makeKey("r", "c.go", "H")
	entries := []baselines.Entry{{Key: a, Count: 1}, {Key: b, Count: 2}}
	t.Run("as listed", func(t *testing.T) {
		over, stale := baselines.Compare(entries, []baselines.Finding{makeFinding(a), makeFinding(b), makeFinding(b)})
		if len(over) != 0 || len(stale) != 0 {
			t.Fatalf("over %v, stale %v; want neither", over, stale)
		}
	})
	t.Run("a new finding fails, with every finding of its key", func(t *testing.T) {
		over, _ := baselines.Compare(entries, []baselines.Finding{makeFinding(a), makeFinding(a), makeFinding(b), makeFinding(b), makeFinding(c)})
		if len(over) != 3 || over[0].Key != a || over[2].Key != c {
			t.Fatalf("over = %v, want a's two findings and c's", over)
		}
	})
	t.Run("a fixed finding leaves a stale entry", func(t *testing.T) {
		_, stale := baselines.Compare(entries, []baselines.Finding{makeFinding(b)})
		if want := []baselines.Entry{{Key: a, Count: 0}, {Key: b, Count: 1}}; !slices.Equal(stale, want) {
			t.Fatalf("stale = %v, want %v", stale, want)
		}
	})
}

func TestShrinkNeverGrows(t *testing.T) {
	a, b, c := makeKey("r", "a.go", "F"), makeKey("r", "b.go", "G"), makeKey("r", "c.go", "H")
	entries := []baselines.Entry{{Key: a, Count: 1}, {Key: b, Count: 3}}
	got := baselines.Shrink(entries, []baselines.Finding{makeFinding(a), makeFinding(a), makeFinding(b), makeFinding(c)})
	if want := []baselines.Entry{{Key: a, Count: 1}, {Key: b, Count: 1}}; !slices.Equal(got, want) {
		t.Fatalf("Shrink = %v, want %v", got, want)
	}
}

func TestGrown(t *testing.T) {
	a, b, c, d := makeKey("r", "a.go", "F"), makeKey("r", "b.go", "G"), makeKey("r", "c.go", "H"), makeKey("new", "d.go", "I")
	prev := baselines.File{Rules: []string{"r"}, Entries: []baselines.Entry{{Key: a, Count: 2}, {Key: b, Count: 1}}}
	next := baselines.File{Rules: []string{"r", "new"}, Entries: []baselines.Entry{
		{Key: a, Count: 1}, {Key: b, Count: 2}, {Key: c, Count: 1}, {Key: d, Count: 3},
	}}
	// b grew and c is new, and d grew too: a rule landing now lands with no entry.
	if got, want := baselines.FindGrown(prev, next), next.Entries[1:4]; !slices.Equal(got, want) {
		t.Fatalf("FindGrown = %v, want %v", got, want)
	}
	shrunk := baselines.File{Rules: prev.Rules, Entries: prev.Entries[:1]}
	if got := baselines.FindGrown(prev, shrunk); len(got) != 0 {
		t.Fatalf("Grown on a shrink = %v, want none", got)
	}
}

func TestRuleProblems(t *testing.T) {
	file := baselines.File{Rules: []string{"kept", "gone"}}
	problems := file.CheckRules([]string{"kept", "added"})
	if len(problems) != 1 || !strings.Contains(problems[0], "gone is") {
		t.Fatalf("CheckRules = %q, want one for the gone rule alone: an unlisted rule holds no old finding", problems)
	}
}

func TestScope(t *testing.T) {
	src := `package p

import "fmt"

var limit, other = 1, 2

type T[X any] struct{}

func (t *T[X]) Method() { fmt.Println("in method") }

func Plain() { fmt.Println("in plain") }
`
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, "p.go", src, 0)
	if err != nil {
		t.Fatal(err)
	}
	at := func(text string) token.Pos { return file.Pos() + token.Pos(strings.Index(src, text)) }
	for text, want := range map[string]string{
		`"fmt"`: "import", "1, 2": "limit", "struct{}": "T", "in method": "T.Method", "in plain": "Plain",
	} {
		if got := baselines.FindScope(file, at(text)); got != want {
			t.Errorf("Scope at %s = %q, want %q", text, got, want)
		}
	}
	if got := baselines.FindScope(file, file.Package); got != "" {
		t.Errorf("Scope at the package clause = %q, want none", got)
	}
}
