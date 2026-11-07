package goldentest

import (
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/wrapperspb"

	"telephone.computer/shared/logtest"
)

// A message writes one line whatever its map's order, and the line decodes back to the message; one that does not
// encode, such as a string that is not UTF-8, fails the test and writes nothing.
func TestHexWritesAMessageAsOneLineThatDecodesBack(t *testing.T) {
	t.Parallel()
	fields := map[string]any{}
	for i := range 16 {
		fields[fmt.Sprint("field ", i)] = i
	}
	m, err := structpb.NewStruct(fields)
	if err != nil {
		t.Fatal(err)
	}
	line := Hex(t, m)
	for range 20 {
		if again := Hex(t, m); again != line {
			t.Fatalf("Hex wrote %s, then %s", line, again)
		}
	}
	b, err := hex.DecodeString(line)
	back := &structpb.Struct{}
	if err = errors.Join(err, proto.Unmarshal(b, back)); err != nil || !proto.Equal(back, m) {
		t.Errorf("Hex's line decodes to %v, %v; want %v", back, err, m)
	}

	encoding := &logtest.T{TB: t}
	line = Hex(encoding, wrapperspb.String("\xff"))
	if failed := encoding.End(); line != "" || len(failed) != 1 {
		t.Errorf("a message that does not encode wrote %q, and failed the test with %q; want nothing, once", line, failed)
	}
}

// A golden lives in a testdata folder, which Check finds in the path its caller names, cleaned: testdata/golden.txt
// holds "a\n". Check refuses any other path, or an absolute one, before it reads or writes the file, so a golden
// whose output matches still fails there.
func TestCheckTakesOnlyAGoldenInATestdataFolder(t *testing.T) {
	t.Parallel()
	absolute, err := filepath.Abs(filepath.Join("testdata", "golden.txt"))
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		file    string
		refused string // what the refusal says; empty: taken
	}{
		"a golden in the package's testdata":    {file: "testdata/golden.txt"},
		"a golden in another folder's testdata": {file: "../goldentest/testdata/golden.txt"},
		"an absolute path":                      {file: absolute, refused: "is absolute"},
		"no testdata folder":                    {file: "golden.txt", refused: "in no testdata folder"},
		"a testdata folder cleaned away":        {file: "testdata/../testdata.txt", refused: "in no testdata folder"},
		"a folder named like it":                {file: "testdatas/golden.txt", refused: "in no testdata folder"},
		"a file named testdata":                 {file: "golden/testdata", refused: "in no testdata folder"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			checked := &logtest.T{TB: t}
			Check(checked, tc.file, []byte("a\n"))
			failed := checked.End()
			if tc.refused == "" && len(failed) > 0 || tc.refused != "" && (len(failed) != 1 ||
				!strings.Contains(failed[0], tc.refused)) {
				t.Errorf("Check of %s failed with %q; want it refused: %q", tc.file, failed, tc.refused)
			}
		})
	}
}

// A golden that holds the output passes, and one that differs fails naming the first line that differs, each side's
// as it is, or says how to write a missing one. Under -update the output replaces the golden, or makes it, whole.
func TestCheckHoldsTheOutputToTheGoldenOrRewritesIt(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		golden  string // the golden's bytes before the check
		missing bool   // no golden before the check
		got     string // the test's output
		rewrite bool   // run as under -update
		fails   []string
		after   string // the golden's bytes after the check, when there is one
	}{
		"a golden that holds the output": {golden: "a\nb\n", got: "a\nb\n", after: "a\nb\n"},
		"a changed line": {golden: "a\nb\n", got: "a\nc\n", after: "a\nb\n",
			fails: []string{`line 2`, `as "b\n"`, `as "c\n"`}},
		"a line more": {golden: "a\n", got: "a\nb\n", after: "a\n", fails: []string{`line 2`, `as ""`, `as "b\n"`}},
		"a line ending less": {golden: "a\n", got: "a", after: "a\n",
			fails: []string{`line 1`, `as "a\n"`, `as "a";`}},
		"a missing golden":               {missing: true, got: "a\n", fails: []string{"no such file"}},
		"a golden -update rewrites":      {golden: "a\nb\n", got: "c\n", rewrite: true, after: "c\n"},
		"a missing golden -update makes": {missing: true, got: "c\n", rewrite: true, after: "c\n"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			file := filepath.Join(dir, "golden.txt")
			if !tc.missing {
				if err := os.WriteFile(file, []byte(tc.golden), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			checked := &logtest.T{TB: t}
			check(checked, file, []byte(tc.got), tc.rewrite)
			failed := checked.End()
			if len(failed) != min(len(tc.fails), 1) {
				t.Fatalf("failed with %q; want %d failures", failed, min(len(tc.fails), 1))
			}
			if len(tc.fails) > 0 {
				for _, phrase := range append(slices.Clip(tc.fails), "go test -run "+t.Name()+" -update") {
					if !strings.Contains(failed[0], phrase) {
						t.Errorf("failed with %q; want it to say %q", failed[0], phrase)
					}
				}
			}

			var files, want []string
			if tc.after != "" {
				want = []string{"golden.txt"}
			}
			entries, err := os.ReadDir(dir)
			for _, e := range entries {
				files = append(files, e.Name())
			}
			if err != nil || !slices.Equal(files, want) {
				t.Fatalf("the folder holds %q, %v; want %q", files, err, want)
			}
			if after, err := os.ReadFile(file); tc.after != "" && (err != nil || string(after) != tc.after) {
				t.Errorf("the golden is %q, %v; want %q", after, err, tc.after)
			}
			if !tc.rewrite {
				return
			}
			info, err := os.Stat(file)
			if err != nil {
				t.Fatal(err)
			}
			if mode := info.Mode().Perm(); mode != 0o644 {
				t.Errorf("-update wrote a golden of mode %v; want -rw-r--r--, as git checks one out", mode)
			}
		})
	}
}

// A golden is committed, so it holds no user's content (C21): output that holds the content sentinel, in any form
// logtest.Holds finds, fails naming the form and not the output, and writes nothing, under -update or not, even when
// the golden holds the same bytes.
func TestCheckRefusesOutputThatHoldsContent(t *testing.T) {
	t.Parallel()
	content := "a " + logtest.Sentinel + "\n"
	for name, tc := range map[string]struct {
		golden  string // the golden's bytes before and after the check; empty: no golden
		got     string
		rewrite bool
	}{
		"a golden -update would rewrite":   {golden: "a\n", got: content, rewrite: true},
		"a golden -update would make":      {got: content, rewrite: true},
		"in hex":                           {golden: "a\n", got: hex.EncodeToString([]byte(content)), rewrite: true},
		"a golden that holds the same too": {golden: content, got: content},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			file := filepath.Join(dir, "golden.txt")
			if tc.golden != "" {
				if err := os.WriteFile(file, []byte(tc.golden), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			checked := &logtest.T{TB: t}
			check(checked, file, []byte(tc.got), tc.rewrite)
			failed := checked.End()
			if len(failed) != 1 || !strings.Contains(failed[0], "holds content") {
				t.Fatalf("failed with %q; want one failure that says the output holds content", failed)
			}
			if form, ok := logtest.Holds(failed[0]); ok {
				t.Errorf("the failure holds the output's content, %s", form)
			}
			entries, err := os.ReadDir(dir)
			after, readErr := os.ReadFile(file)
			if tc.golden == "" && (err != nil || len(entries) > 0) {
				t.Errorf("the folder holds %v, %v; want nothing written", entries, err)
			}
			if tc.golden != "" && (err != nil || len(entries) != 1 || readErr != nil || string(after) != tc.golden) {
				t.Errorf("the folder holds %v, %v, and the golden %q, %v; want the golden alone, as it was", entries,
					err, after, readErr)
			}
		})
	}
}

// -update writes the golden through a file beside it that is new, and its own: a symlink left beside the golden, as
// a commit could leave one under the name a fixed temporary file would take, is not followed, and a write that fails
// leaves nothing beside the golden that could be committed.
func TestUpdateWritesThroughANewFileOfItsOwn(t *testing.T) {
	t.Parallel()
	t.Run("a symlink beside the golden is not followed", func(t *testing.T) {
		t.Parallel()
		dir, elsewhere := t.TempDir(), filepath.Join(t.TempDir(), "elsewhere.txt")
		file := filepath.Join(dir, "golden.txt")
		err := errors.Join(os.WriteFile(elsewhere, []byte("kept\n"), 0o600), os.Symlink(elsewhere, file+".update"))
		if err != nil {
			t.Fatal(err)
		}
		checked := &logtest.T{TB: t}
		check(checked, file, []byte("c\n"), true)
		failed := checked.End()
		kept, err := os.ReadFile(elsewhere)
		golden, readErr := os.ReadFile(file)
		info, statErr := os.Lstat(file)
		if err = errors.Join(err, readErr, statErr); err != nil || len(failed) > 0 || string(kept) != "kept\n" ||
			string(golden) != "c\n" {
			t.Fatalf("-update failed with %q, %v; left the file the symlink names %q and the golden %q; want the "+
				"golden written, and the other kept", failed, err, kept, golden)
		}
		if !info.Mode().IsRegular() {
			t.Errorf("the golden is %v; want a file of its own", info.Mode())
		}
	})
	t.Run("a write that fails leaves nothing beside the golden", func(t *testing.T) {
		t.Parallel()
		dir := t.TempDir()
		file := filepath.Join(dir, "golden.txt")
		if err := os.MkdirAll(filepath.Join(file, "in"), 0o700); err != nil { // a folder, which no file replaces
			t.Fatal(err)
		}
		checked := &logtest.T{TB: t}
		check(checked, file, []byte("c\n"), true)
		failed := checked.End()
		entries, err := os.ReadDir(dir)
		if err != nil || len(failed) != 1 || len(entries) != 1 {
			t.Errorf("-update failed with %q; left %v, %v; want one failure and only the folder", failed, entries, err)
		}
	})
}
