package nodisk_test

import (
	"path/filepath"
	"slices"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/analyzers/nodisk"
	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
)

func TestNoDisk(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), nodisk.Analyzer,
		"telephone.computer/server/api",
		"telephone.computer/server/ingest",
		"telephone.computer/server/llm",
		"telephone.computer/shared/direct",
	)
}

// The check loads a package's dependencies from export data (tools/driver), where analysistest type-checks them from
// source: a net that the content path reaches only through net/http then holds just the objects net/http names. The
// rule still finds a connection there.
func TestNoDiskOnExportData(t *testing.T) {
	t.Parallel()
	found, err := driver.Run(filepath.Join("testdata", "exported"), driver.FixtureEnv("-mod=mod"),
		[]*analysis.Analyzer{nodisk.Analyzer}, "./...")
	if err != nil {
		t.Fatal(err)
	}
	want := []baselines.Finding{{
		Key: baselines.Key{Rule: "nodisk", File: "server/llm/llm.go", Scope: "Hijacked"}, Pos: "server/llm/llm.go:9:12",
		Message: "w.(http.Hijacker).Hijack (func() (net.Conn, *bufio.ReadWriter, error)) is a connection, holds one or " +
			"returns one: the content path holds raw content in memory alone, and sends it only in net/http's requests",
	}}
	if !slices.Equal(found, want) {
		t.Fatalf("Run =\n%v\nwant\n%v", found, want)
	}
}
