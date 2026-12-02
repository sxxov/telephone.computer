package packages

import (
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/lint"
)

// A listed one-word package with its main file passes; a doc.go, a missing main file, a doc beside it, a name the list
// lacks and a <pkg>test package are each reported, for a command by its folder's name, and a package of tests alone
// is not judged.
func TestPackages(t *testing.T) {
	t.Parallel()
	analyzer := newAnalyzer("one\ndocgo\nmissing\nstray\nphone\nreview\n")
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), analyzer,
		"one", "docgo", "missing", "stray", "runtogether", "phonetest", "review", "badcmd", "onlytests")
}

func TestTheListRefusesACompoundSpellingAndARepeat(t *testing.T) {
	t.Parallel()
	_, err := parseWords("search\nSearchText\nsearch-text\nsearch # again\n")
	for _, want := range []string{`:2: "SearchText"`, `:3: "search-text"`, `:4: "search" is listed twice`} {
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("parseWords = %v, want an error naming %s", err, want)
		}
	}
}

func TestTheRepositorysListParses(t *testing.T) {
	t.Parallel()
	if _, err := parseWords(lint.PackagesText); err != nil {
		t.Fatal(err)
	}
}
