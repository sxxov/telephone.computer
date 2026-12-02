package main

import (
	"io/fs"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// productMark is a want mark on a product's first line: // want in a BuildConfig.java, <!-- want in an Info.plist. A
// product is one build's, so its finding is the file's, at its first line.
var productMark = regexp.MustCompile(`(?://|<!--) want "([^"]*)"`)

// staging is the fixtures' [env] TELEPHONE_SERVER, as mise.toml's.
const staging = "https://telephone-computer-staging-v3.fly.dev"

// buildJudge runs judge over every product under dir, its findings at each refused product's first line.
func buildJudge(t *testing.T, dev bool) func(dir string) ([]baselines.Finding, error) {
	return func(dir string) ([]baselines.Finding, error) {
		var found []baselines.Finding
		err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return err
			}
			v, err := judge(t.Context(), func(string) {}, path, staging, dev)
			if err != nil || v.refusal == "" {
				return err
			}
			rel, err := filepath.Rel(dir, path)
			found = append(found, baselines.Finding{Pos: filepath.ToSlash(rel) + ":1", Message: v.refusal})
			return err
		})
		return found, err
	}
}

// Every build's product that carries a server other than [env]'s https one, from whatever input, fails at its mark:
// each build type of Android's (debug, release and the benchmark one) and the iOS app's Info.plist, and what https
// cannot read as one URL. The dev builds' may talk to loopback instead, over plain http too.
func TestProductsFailAtTheirMarks(t *testing.T) {
	t.Run("build", func(t *testing.T) {
		fixture.Lint(t, filepath.Join("testdata", "build"), productMark, nil, buildJudge(t, false))
	})
	t.Run("dev", func(t *testing.T) {
		fixture.Lint(t, filepath.Join("testdata", "dev"), productMark, nil, buildJudge(t, true))
	})
}

// A built app's Info.plist is binary, as xcodebuild writes it for the Simulator, and reads as its XML does.
func TestABinaryInfoPlistReadsAsItsXML(t *testing.T) {
	for _, c := range []string{"staging", "http", "missing"} {
		t.Run(c, func(t *testing.T) {
			xml := filepath.Join("testdata", "build", "ios", c, plist)
			binary := filepath.Join(t.TempDir(), plist)
			if err := command.Run(t.Context(), command.Spec{}, "plutil", "-convert", "binary1", "-o", binary,
				xml); err != nil {
				t.Fatal(err)
			}
			for _, dev := range []bool{false, true} {
				want, err := judge(t.Context(), func(string) {}, xml, staging, dev)
				if err != nil {
					t.Fatal(err)
				}
				got, err := judge(t.Context(), func(string) {}, binary, staging, dev)
				if err != nil {
					t.Fatal(err)
				}
				// plutil names the file it read, which the two differ in.
				got.refusal = strings.ReplaceAll(got.refusal, binary, xml)
				if got != want {
					t.Errorf("dev %v: the binary reads as %+v; its XML as %+v", dev, got, want)
				}
			}
		})
	}
}

func TestAProductItHasNoReaderForIsAnError(t *testing.T) {
	if _, err := judge(t.Context(), func(string) {}, filepath.Join("testdata", "build"), staging, false); err == nil {
		t.Error("judge read a folder as a product")
	}
}

// [env]'s TELEPHONE_SERVER is itself held to https, so a build that carries it, a dev one's included, fails while it
// is plain http; a dev build's loopback still passes.
func TestOurServerIsHeldToHTTPS(t *testing.T) {
	for _, c := range []struct {
		name, raw, ours string
		dev             bool
		refusal         string
	}{
		{"staging over https", staging, staging, false, ""},
		{"ours over plain http", "http://staging.example", "http://staging.example", false, "[env]'s TELEPHONE_SERVER is not https"},
		{"ours over plain http in a dev build", "http://staging.example", "http://staging.example", true, "[env]'s TELEPHONE_SERVER is not https"},
		{"ours with no host", "https:staging.example", "https:staging.example", false, "[env]'s TELEPHONE_SERVER is not https"},
		{"loopback in a dev build while ours is plain http", "http://127.0.0.1:8787", "http://staging.example", true, ""},
		{"loopback over https in a dev build", "https://localhost:8787", staging, true, ""},
		{"loopback by another scheme in a dev build", "ws://localhost:8787", staging, true, "a dev build talks to [env]'s TELEPHONE_SERVER"},
		{"no ours at all", staging, "", false, "an app build talks to [env]'s TELEPHONE_SERVER, , over https"},
	} {
		t.Run(c.name, func(t *testing.T) {
			_, refusal := judgeServer(c.raw, c.ours, c.dev)
			if c.refusal == "" && refusal != "" || !strings.HasPrefix(refusal, c.refusal) {
				t.Errorf("allowed(%q, %q, %v) refuses %q; want %q", c.raw, c.ours, c.dev, refusal, c.refusal)
			}
		})
	}
}
