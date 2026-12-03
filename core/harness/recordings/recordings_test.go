package recordings

import (
	"encoding/json"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/core/replay/layout"
)

// A recording anywhere under a network's testdata is listed, even outside a case's folder, so the review check reads
// it; a stamp, a report, or a recording outside testdata is not.
func TestEveryRecordingUnderANetworksTestdataIsACase(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	listed := []string{
		JoinPath(root, "instagram", "dm"),
		filepath.Join(root, "whatsapp", layout.Testdata, "stray"+layout.Extension),
		JoinPath(root, "whatsapp", "app-sends"),
		filepath.Join(root, "whatsapp", layout.Testdata, "app-sends", "deeper", "again"+layout.Extension),
	}
	unlisted := []string{
		JoinPath(root, "whatsapp", "app-sends") + layout.StampSuffix,
		layout.ReportPath(JoinPath(root, "whatsapp", "app-sends")),
		filepath.Join(root, "whatsapp", layout.CaseFile),
		filepath.Join(root, "whatsapp", "other", layout.CaseFile),
	}
	for _, path := range append(slices.Clone(listed), unlisted...) {
		if err := errors.Join(os.MkdirAll(filepath.Dir(path), 0o755), os.WriteFile(path, nil, 0o600)); err != nil {
			t.Fatal(err)
		}
	}
	got, err := listRecordings(root)
	if err != nil {
		t.Fatal(err)
	}
	if slices.Sort(listed); !slices.Equal(got, listed) {
		t.Errorf("listed %q, not %q", got, listed)
	}
}

// A tree without a recording fails the test that reads its cases: a moved folder must not pass as zero cases.
func TestATreeWithoutARecordingIsAnError(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	path := JoinPath(root, "whatsapp", "app-sends") + layout.StampSuffix
	if err := errors.Join(os.MkdirAll(filepath.Dir(path), 0o755), os.WriteFile(path, nil, 0o600)); err != nil {
		t.Fatal(err)
	}
	if paths, err := listRecordings(root); err == nil {
		t.Errorf("a tree holding only a stamp listed %q", paths)
	}
}

// The networks folder is the module's, found from any folder below the go.mod.
func TestTheNetworksFolderIsBesideTheNearestGoMod(t *testing.T) {
	t.Parallel()
	module := t.TempDir()
	deep := filepath.Join(module, "replay", "cmd", "review")
	if err := errors.Join(os.MkdirAll(deep, 0o755),
		os.WriteFile(filepath.Join(module, "go.mod"), nil, 0o600)); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{module, deep} {
		if got, err := findNetworks(dir); err != nil || got != filepath.Join(module, layout.Networks) {
			t.Errorf("from %s: %q, %v", dir, got, err)
		}
	}
}

// A staged recording is the bytes given, alone in its folder, with the report beside it as the recorder writes one: a
// JSON count per entry. A nil report writes none, which a reviewer must refuse.
func TestStageWritesTheRecordingAndItsReport(t *testing.T) {
	t.Parallel()
	report := map[string]int{"recorder failures": 0, "keep_token WAWebProtobufsE2E.Message.conversation": 2}
	path := Stage(t, []byte("{\"v\":1}\n"), report)
	recording, recordingErr := os.ReadFile(path)
	written, reportErr := os.ReadFile(layout.ReportPath(path))
	if err := errors.Join(recordingErr, reportErr); err != nil {
		t.Fatal(err)
	}
	var read map[string]int
	if err := json.Unmarshal(written, &read); err != nil || string(recording) != "{\"v\":1}\n" ||
		!maps.Equal(read, report) {
		t.Errorf("staged %q with the report %q (%v)", recording, written, err)
	}
	bare := Stage(t, nil, nil)
	if filepath.Dir(bare) == filepath.Dir(path) {
		t.Error("two staged recordings share a folder")
	}
	if _, err := os.Stat(layout.ReportPath(bare)); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("a nil report wrote a report: %v", err)
	}
}
