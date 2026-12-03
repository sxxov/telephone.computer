package golden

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

	"telephone.computer/shared/harness/sink"
)

// makeNumbered makes a message whose map holds n fields, which Go ranges over in a new order each time.
func makeNumbered(n int) *structpb.Struct {
	s := &structpb.Struct{Fields: map[string]*structpb.Value{}}
	for i := range n {
		s.Fields[fmt.Sprint("field ", i)] = structpb.NewNumberValue(float64(i))
	}
	return s
}

// A message writes its encoding in lower-case hex, the same line on every call whatever its map's order, and the line
// decodes back to the message. One that does not encode, such as a string that is not UTF-8, fails the test on each
// call and writes nothing.
func TestHexWritesAMessageAsOneLineThatDecodesBack(t *testing.T) {
	t.Parallel()
	const calls = 20
	for name, tc := range map[string]struct {
		m     proto.Message
		want  string // the line; empty: any line that decodes back to m
		fails bool   // m does not encode
	}{
		"a message, in lower-case hex": {m: wrapperspb.String("a"), want: "0a0161"},
		"a map, whatever its order":    {m: makeNumbered(16)},
		"a string that is not UTF-8":   {m: wrapperspb.String("\xff"), fails: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			encoding := &sink.T{TB: t}
			var lines []string
			for range calls {
				if line := EncodeHex(encoding, tc.m); !slices.Contains(lines, line) {
					lines = append(lines, line)
				}
			}
			failed := encoding.End()
			if tc.fails {
				if !slices.Equal(lines, []string{""}) || len(failed) != calls {
					t.Errorf("%d calls wrote %q and failed the test %d times; want nothing, failing each", calls, lines,
						len(failed))
				}
				return
			}
			if len(lines) != 1 || len(failed) > 0 {
				t.Fatalf("%d calls wrote %q and failed the test with %q; want one line", calls, lines, failed)
			}
			b, err := hex.DecodeString(lines[0])
			back := tc.m.ProtoReflect().New().Interface()
			if err = errors.Join(err, proto.Unmarshal(b, back)); err != nil || !proto.Equal(back, tc.m) ||
				tc.want != "" && lines[0] != tc.want {
				t.Errorf("Hex wrote %s, which decodes to %v, %v; want %q, which decodes to %v", lines[0], back, err,
					tc.want, tc.m)
			}
		})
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
		"a golden in another folder's testdata": {file: "../golden/testdata/golden.txt"},
		"an absolute path":                      {file: absolute, refused: "is absolute"},
		"no testdata folder":                    {file: "golden.txt", refused: "in no testdata folder"},
		"a testdata folder cleaned away":        {file: "testdata/../testdata.txt", refused: "in no testdata folder"},
		"a folder named like it":                {file: "testdatas/golden.txt", refused: "in no testdata folder"},
		"a file named testdata":                 {file: "golden/testdata", refused: "in no testdata folder"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			checked := &sink.T{TB: t}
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
			checked := &sink.T{TB: t}
			checkOrRewrite(checked, file, []byte(tc.got), tc.rewrite)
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
// sink.FindSentinel finds, fails naming the form and not the output, and writes nothing, under -update or not, even
// when the golden holds the same bytes.
func TestCheckRefusesOutputThatHoldsContent(t *testing.T) {
	t.Parallel()
	content := "a " + sink.Sentinel + "\n"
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
			checked := &sink.T{TB: t}
			checkOrRewrite(checked, file, []byte(tc.got), tc.rewrite)
			failed := checked.End()
			if len(failed) != 1 || !strings.Contains(failed[0], "holds content") {
				t.Fatalf("failed with %q; want one failure that says the output holds content", failed)
			}
			if form, ok := sink.FindSentinel(failed[0]); ok {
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
// leaves nothing beside the golden that could be committed. Neither touches a file outside the golden's folder.
func TestUpdateWritesThroughANewFileOfItsOwn(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		beside func(file, elsewhere string) error // what the golden's folder holds before -update
		fails  bool                               // the write fails, and writes no golden
		holds  []string                           // the folder's entries after
	}{
		"a symlink beside the golden is not followed": {
			beside: func(file, elsewhere string) error { return os.Symlink(elsewhere, file+".update") },
			holds:  []string{"golden.txt", "golden.txt.update"},
		},
		"a write that fails leaves nothing beside the golden": {
			// a folder where the golden goes, which no file replaces
			beside: func(file, _ string) error { return os.MkdirAll(filepath.Join(file, "in"), 0o700) },
			fails:  true, holds: []string{"golden.txt"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir, elsewhere := t.TempDir(), filepath.Join(t.TempDir(), "elsewhere.txt")
			file := filepath.Join(dir, "golden.txt")
			err := errors.Join(os.WriteFile(elsewhere, []byte("kept\n"), 0o600), tc.beside(file, elsewhere))
			if err != nil {
				t.Fatal(err)
			}
			checked := &sink.T{TB: t}
			checkOrRewrite(checked, file, []byte("c\n"), true)
			if failed := checked.End(); len(failed) > 1 || tc.fails != (len(failed) == 1) {
				t.Errorf("-update failed with %q; want it to fail once: %v", failed, tc.fails)
			}
			var holds []string
			entries, err := os.ReadDir(dir)
			for _, e := range entries {
				holds = append(holds, e.Name())
			}
			kept, readErr := os.ReadFile(elsewhere)
			if err = errors.Join(err, readErr); err != nil || !slices.Equal(holds, tc.holds) ||
				string(kept) != "kept\n" {
				t.Errorf("the folder holds %q, and the file outside it %q, %v; want %q, and it kept", holds, kept, err,
					tc.holds)
			}
			if tc.fails {
				return
			}
			golden, err := os.ReadFile(file)
			info, statErr := os.Lstat(file)
			var mode os.FileMode
			if statErr == nil {
				mode = info.Mode()
			}
			if err = errors.Join(err, statErr); err != nil || string(golden) != "c\n" || !mode.IsRegular() {
				t.Errorf("the golden is %q, %v, of mode %v; want \"c\\n\" in a file of its own", golden, err, mode)
			}
		})
	}
}
