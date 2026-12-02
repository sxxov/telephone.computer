package probe

import (
	"path/filepath"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
	ws "telephone.computer/tools/internal/workspace"
)

// A folder written out, or from analysistest, is reported at each lister; named through Listed, it is not.
func TestListers(t *testing.T) {
	analysistest.Run(t, analysistest.TestData(), nil, "p")                                    // want `name a folder go list reads through fixture.PrepareListed`
	analysistest.RunWithSuggestedFixes(t, analysistest.TestData(), nil, "p")                  // want `name a folder go list reads through fixture.PrepareListed`
	_, _ = driver.Run(filepath.Join("testdata", "m"), nil, nil, "./...")                      // want `name a folder go list reads through fixture.PrepareListed`
	_, _ = ws.ListPackages(t.Context(), "testdata/m", nil, false, ".")                        // want `name a folder go list reads through fixture.PrepareListed`
	_, _ = ws.ListUnanalysedPackages(t.Context(), (filepath.Join("testdata", "r")), nil, "c") // want `name a folder go list reads through fixture.PrepareListed`

	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), nil, "p")
	analysistest.RunWithSuggestedFixes(t, fixture.PrepareListed(t, analysistest.TestData()), nil, "p")
	_, _ = driver.Run(fixture.PrepareListed(t, filepath.Join("testdata", "m")), nil, nil, "./...")
	_, _ = ws.ListPackages(t.Context(), fixture.PrepareListed(t, "testdata/m"), nil, false, ".")
	_, _ = ws.ListMatchedPackages(t.Context(), (fixture.PrepareListed(t, t.TempDir())), nil, "./...")
	_, _ = ws.ListUnanalysedPackages(t.Context(), fixture.PrepareListed(t, filepath.Join("testdata", "r")), nil, "c")
	_, _ = ws.FindFolder("testdata/m/go.mod", ".") // no lister
}

// A t.TempDir folder is outside the module, so go test keys on nothing there: it needs no Listed, from T or TB, or
// through a variable every assignment gives one. A folder only derived from one, as a path joined to it, is not one.
func TestTempDir(t *testing.T) {
	_, _ = ws.ListMatchedPackages(t.Context(), t.TempDir(), nil, "./...")
	var tb testing.TB = t
	_, _ = ws.ListMatchedPackages(t.Context(), tb.TempDir(), nil, "./...")
	temp := t.TempDir()
	_, _ = driver.Run(temp, nil, nil, "./...")
	_, _ = driver.Run(filepath.Join(temp, "m"), nil, nil, "./...") // want `name a folder go list reads through fixture.PrepareListed`
}

// A variable is held when every assignment gives it a call to Listed: given one, or two; given one then something else,
// or a value of a call's several, or a loop's, it is not. Another argument than the folder, a file through Outside and
// a parameter's folder are reported or not by those rules alone.
func TestVariables(t *testing.T) {
	dir := fixture.PrepareListed(t, "testdata/m")
	_, _ = driver.Run(dir, nil, nil, "./...")
	var declared = fixture.PrepareListed(t, "testdata/m")
	_, _ = driver.Run(declared, nil, nil, "./...")
	twice := fixture.PrepareListed(t, "testdata/m")
	twice = fixture.PrepareListed(t, "testdata/r")
	_, _ = driver.Run(twice, nil, nil, "./...")

	changed := fixture.PrepareListed(t, "testdata/m")
	changed = filepath.Join(changed, "sub")
	_, _ = driver.Run(changed, nil, nil, "./...") // want `name a folder go list reads through fixture.PrepareListed`
	late := "testdata/m"
	late = fixture.PrepareListed(t, late)
	_, _ = driver.Run(late, nil, nil, "./...") // want `name a folder go list reads through fixture.PrepareListed`
	split, err := filepath.Abs("testdata/m")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = driver.Run(split, nil, nil, "./...") // want `name a folder go list reads through fixture.PrepareListed`
	for _, each := range []string{fixture.PrepareListed(t, "testdata/m")} {
		_, _ = driver.Run(each, nil, nil, "./...") // want `name a folder go list reads through fixture.PrepareListed`
	}
	_, _ = driver.Run(fixture.FindOutside(t, "go.mod"), nil, nil, "./...") // want `name a folder go list reads through fixture.PrepareListed`
	_, _ = driver.Run(dir, []string{"testdata"}, nil, "testdata")
}

func helper(t *testing.T, dir string) {
	_, _ = driver.Run(dir, nil, nil, "./...")                           // want `name a folder go list reads through fixture.PrepareListed`
	_, _ = driver.Run(fixture.PrepareListed(t, dir), nil, nil, "./...") // the caller's folder, named at the lister
}
