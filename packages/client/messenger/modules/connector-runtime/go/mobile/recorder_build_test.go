package mobile

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// The recorder must never ship (V1-13). This builds the package the way
// build-mobile.sh does for a release (its tags, read from the script, so the
// two cannot drift) and checks the build, not the source: the files Go
// compiles, the packages it links, and the symbols in the compiled package.
// The recorder build is the control: it must show each, so the check cannot
// pass by looking at nothing. build-mobile.sh checks the bound artifacts the
// same way after each bind.
func TestAReleaseBuildHoldsNoRecorder(t *testing.T) {
	tags := releaseTags(t)
	release := inspectBuild(t, tags)
	recorder := inspectBuild(t, tags+" recorder")
	const replayPackage = "telephone.computer/connector-runtime/replay"
	marks := []string{replayPackage + ".", "mobile.recorderTap", "mobile.newRecorderMC", "mobile.clientTap"}
	if slices.Contains(release.files, "recorder_tap.go") || !slices.Contains(release.files, "recorder_release.go") {
		t.Errorf("release build compiles %v", release.files)
	}
	if !slices.Contains(recorder.files, "recorder_tap.go") || slices.Contains(recorder.files, "recorder_release.go") {
		t.Errorf("recorder build compiles %v", recorder.files)
	}
	if slices.Contains(release.packages, replayPackage) || !slices.Contains(recorder.packages, replayPackage) {
		t.Errorf("the replay package is linked: release %v, recorder %v",
			slices.Contains(release.packages, replayPackage), slices.Contains(recorder.packages, replayPackage))
	}
	for _, mark := range marks {
		if strings.Contains(release.symbols, mark) {
			t.Errorf("the release build has a %s symbol", mark)
		}
		if !strings.Contains(recorder.symbols, mark) {
			t.Errorf("the recorder build has no %s symbol, so this check proves nothing", mark)
		}
	}
}

// releaseTags are the tags build-mobile.sh builds a release with.
func releaseTags(t *testing.T) string {
	t.Helper()
	script, err := os.ReadFile(filepath.Join("..", "..", "scripts", "build-mobile.sh"))
	if err != nil {
		t.Fatal(err)
	}
	found := regexp.MustCompile(`(?m)^tags="([^"$]+)"$`).FindAllSubmatch(script, -1)
	if len(found) != 1 {
		t.Fatalf("build-mobile.sh sets its release tags in %d lines like tags=\"...\"; want one", len(found))
	}
	return string(found[0][1])
}

type buildView struct {
	files, packages []string
	symbols         string
}

func inspectBuild(t *testing.T, tags string) buildView {
	t.Helper()
	archive := filepath.Join(t.TempDir(), "mobile.a")
	goTool(t, "build", "-tags", tags, "-buildmode=archive", "-o", archive, ".")
	return buildView{
		files:    strings.Fields(goTool(t, "list", "-tags", tags, "-f", "{{join .GoFiles \" \"}}", ".")),
		packages: strings.Fields(goTool(t, "list", "-tags", tags, "-deps", "-f", "{{.ImportPath}}", ".")),
		symbols:  goTool(t, "tool", "nm", archive),
	}
}

func goTool(t *testing.T, args ...string) string {
	t.Helper()
	out, err := exec.Command("go", args...).Output()
	if err != nil {
		t.Fatalf("go %s: %v", strings.Join(args, " "), err)
	}
	return string(out)
}
