package main

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/tools/internal/agp"
)

// makeMachO returns a thin 64-bit Mach-O's first bytes, as a built app's binaries start, then what it holds.
func makeMachO(holds ...[]byte) []byte {
	return append([]byte{0xcf, 0xfa, 0xed, 0xfe}, bytes.Join(holds, []byte{0})...)
}

// writeApp lays out an iOS app's folder under dir, its Info.plist and each file of files, and returns the Info.plist's
// path.
func writeApp(t *testing.T, dir string, files map[string][]byte) string {

	app := filepath.Join(dir, "Telephone.app")
	files[plist] = []byte("<plist/>")
	for name, content := range files {
		path := filepath.Join(app, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, content, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return filepath.Join(app, plist)
}

// writeVariant lays out an Android module's debug variant under dir, as AGP writes it: its BuildConfig.java and its
// APK, which holds libraries. It returns the BuildConfig.java's path.
func writeVariant(t *testing.T, dir string, libraries map[string][]byte) string {

	config := filepath.Join(dir, "app", "build", "generated", "source", "buildConfig", "debug", "computer", "telephone",
		"app", buildConfig)
	apk := filepath.Join(dir, "app", "build", "outputs", "apk", "debug", "app-debug.apk")
	for _, path := range []string{config, apk} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(config, []byte(buildField(staging)), 0o644); err != nil {
		t.Fatal(err)
	}
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	for name, content := range libraries {
		entry, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write(content); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(apk, archive.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	return config
}

// Which core a build links is read from the binaries it ships: any Mach-O of an iOS app's folder, an extension's
// included, and any native library of an Android variant's APK. A file that is no binary counts for nothing, and a
// build whose binaries hold no bound core reads as none.
func TestTheCoreIsReadFromTheBinariesTheBuildShips(t *testing.T) {
	t.Parallel()
	elf := func(holds ...[]byte) []byte { return append([]byte("\x7fELF"), bytes.Join(holds, nil)...) }
	for _, c := range []struct {
		name    string
		product func(dir string) string
		want    core
	}{
		{"a release app", func(dir string) string {
			return writeApp(t, dir, map[string][]byte{"Telephone": makeMachO(boundMark)})
		}, core{bound: true}},
		{"a replay app, its player in the debug library", func(dir string) string {
			return writeApp(t, dir, map[string][]byte{"Telephone": makeMachO(),
				"Telephone.debug.dylib": makeMachO(boundMark, replayMark)})
		}, core{bound: true, replay: true}},
		{"a replay extension", func(dir string) string {
			return writeApp(t, dir, map[string][]byte{"Telephone": makeMachO(boundMark),
				"PlugIns/Notify.appex/Notify": makeMachO(boundMark, replayMark)})
		}, core{bound: true, replay: true}},
		{"a replay mark in a file that is no binary", func(dir string) string {
			return writeApp(t, dir, map[string][]byte{"Telephone": makeMachO(boundMark), "notes.txt": replayMark})
		}, core{bound: true}},
		{"an app with no bound core", func(dir string) string {
			return writeApp(t, dir, map[string][]byte{"Telephone": makeMachO()})
		}, core{}},
		{"a release APK", func(dir string) string {
			return writeVariant(t, dir, map[string][]byte{"lib/arm64-v8a/libgojni.so": elf(boundMark)})
		}, core{bound: true}},
		{"a replay APK", func(dir string) string {
			return writeVariant(t, dir, map[string][]byte{"lib/arm64-v8a/libgojni.so": elf(boundMark, replayMark)})
		}, core{bound: true, replay: true}},
		{"a replay mark outside the APK's libraries", func(dir string) string {
			return writeVariant(t, dir, map[string][]byte{"lib/arm64-v8a/libgojni.so": elf(boundMark),
				"assets/notes.txt": replayMark})
		}, core{bound: true}},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			got, err := readCore(c.product(t.TempDir()))
			if err != nil || got != c.want {
				t.Errorf("readCore = %+v, %v; want %+v", got, err, c.want)
			}
		})
	}
}

// A product whose build ships no binary there to read is an error, never a release build: an Info.plist outside an
// app's folder, and a BuildConfig.java whose variant wrote no APK.
func TestAProductWithNoBinariesIsAnError(t *testing.T) {
	t.Parallel()
	loose := filepath.Join(t.TempDir(), plist)
	if err := os.WriteFile(loose, []byte("<plist/>"), 0o644); err != nil {
		t.Fatal(err)
	}
	config := writeVariant(t, t.TempDir(), nil)
	apk, err := agp.FindAPK(config)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(apk); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{loose, config, filepath.Join(t.TempDir(), buildConfig)} {
		if got, err := readCore(path); err == nil {
			t.Errorf("readCore(%s) = %+v; want an error", path, got)
		}
	}
}

// A mark that crosses from one chunk of a binary into the next is found.
func TestAMarkAcrossChunksIsFound(t *testing.T) {
	t.Parallel()
	for _, at := range []int{scanChunk - 3, scanChunk + len(replayMark) - 1, 2*scanChunk - 10} {
		content := append(bytes.Repeat([]byte{0}, at), replayMark...)
		got, err := scanMarks(bytes.NewReader(content))
		if err != nil || !got.replay {
			t.Errorf("a mark at %d reads as %+v, %v", at, got, err)
		}
	}
}

// A release build may link only the release core, and a journey's build only the replay build's; neither may link a
// core that cannot be read.
func TestEachBuildLinksItsOwnCore(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		core    core
		journey bool
		refused string
	}{
		{core{bound: true}, false, ""},
		{core{bound: true, replay: true}, false, "links the replay build's core"},
		{core{bound: true, replay: true}, true, ""},
		{core{bound: true}, true, "is a journey's build but links the release core"},
		{core{}, false, "holds no bound core"},
		{core{}, true, "holds no bound core"},
	} {
		refusal := judgeCore(c.core, c.journey)
		if c.refused == "" && refusal != "" || !strings.HasPrefix(refusal, c.refused) {
			t.Errorf("judgeCore(%+v, journey %v) = %q; want %q", c.core, c.journey, refusal, c.refused)
		}
	}
}
