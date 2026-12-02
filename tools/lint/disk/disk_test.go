package disk_test

import (
	"path/filepath"
	"slices"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/lint/disk"
)

func TestNoDisk(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), disk.Analyzer,
		"telephone.computer/server/api",
		"telephone.computer/server/ingest",
		"telephone.computer/server/llm",
		"telephone.computer/shared/direct",
	)
}

// The check loads a package's dependencies from export data (tools/internal/driver), where analysistest type-checks
// them from source: a net that the content path reaches only through other packages then holds just the objects they
// name. The rule still finds a connection there, whichever of net's interfaces are missing. Each case runs alone, since
// one run's packages share the net they decode, and the patterns leave shared/ out, so it loads from export data too.
func TestNoDiskOnExportData(t *testing.T) {
	t.Parallel()
	const refusal = " is a connection, holds one or returns one: the content path holds raw content in memory alone, " +
		"and sends it only in net/http's requests"
	cases := []struct {
		name, pattern string
		want          baselines.Finding
	}{{
		name: "net/http names Conn and Listener", pattern: "./server/llm",
		want: baselines.Finding{
			Key: baselines.Key{Rule: "disk", File: "server/llm/llm.go", Scope: "Hijacked"}, Pos: "server/llm/llm.go:9:12",
			Message: "w.(http.Hijacker).Hijack (func() (net.Conn, *bufio.ReadWriter, error))" + refusal,
		},
	}, {
		name: "a packet connection with no Conn or PacketConn", pattern: "./server/ingest",
		want: baselines.Finding{
			Key: baselines.Key{Rule: "disk", File: "server/ingest/ingest.go", Scope: "Opened"},
			Pos: "server/ingest/ingest.go:9:6", Message: "packets.UDP (func() *net.UDPConn)" + refusal,
		},
	}, {
		name: "a listener with no Listener", pattern: "./server/ingest/listen",
		want: baselines.Finding{
			Key: baselines.Key{Rule: "disk", File: "server/ingest/listen/listen.go", Scope: "Listened"},
			Pos: "server/ingest/listen/listen.go:9:6", Message: "listeners.TCP (func() *net.TCPListener)" + refusal,
		},
	}}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			found, err := driver.Run(fixture.PrepareListed(t, filepath.Join("testdata", "exported")), driver.MakeFixtureEnv("-mod=mod"),
				[]*analysis.Analyzer{disk.Analyzer}, c.pattern)
			if err != nil {
				t.Fatal(err)
			}
			if want := []baselines.Finding{c.want}; !slices.Equal(found, want) {
				t.Fatalf("Run =\n%v\nwant\n%v", found, want)
			}
		})
	}
}
