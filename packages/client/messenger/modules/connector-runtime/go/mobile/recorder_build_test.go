package mobile

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// The recorder must never ship (V1-13). This builds the package the way
// build-mobile.sh does for a release (its tags, without recorder) and checks
// the build, not the source: the files Go compiles, the packages it links,
// and the symbols in the compiled package. The recorder build is the
// control: it must show each, so the check cannot pass by looking at nothing.
func TestAReleaseBuildHoldsNoRecorder(t *testing.T) {
	release := inspectBuild(t, "sqlite_fts5")
	recorder := inspectBuild(t, "sqlite_fts5 recorder")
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

// goTool runs the go command on this module alone; v3's workspace does not
// hold it.
func goTool(t *testing.T, args ...string) string {
	t.Helper()
	command := exec.Command("go", args...)
	command.Env = append(os.Environ(), "GOWORK=off")
	out, err := command.Output()
	if err != nil {
		t.Fatalf("go %s: %v", strings.Join(args, " "), err)
	}
	return string(out)
}
