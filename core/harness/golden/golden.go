// Package golden holds a test's output to a golden file: a file in a testdata folder that keeps what the code
// under test wrote, which another language's tests, such as the apps' decoders, may read too. A change to the output
// fails until go test -update rewrites the file, and the golden's diff is what review reads (RFC §9.2).
package golden

import (
	"bytes"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"

	"telephone.computer/shared/harness/sink"
)

var update = flag.Bool("update", false, "golden: rewrite each golden file from its test's output")

// Check fails t unless file holds exactly got, naming the first line that differs. Under -update it writes got to
// file instead, whole, and passes. file is a path from the test's package folder with a testdata folder in it, once
// cleaned; Check refuses any other, and an absolute one, before it reads or writes anything. A golden is committed,
// so Check fails, and writes nothing, when got holds the content sentinel in any form sink.FindSentinel finds.
func Check(t testing.TB, file string, got []byte) {
	t.Helper()
	if err := checkPlaced(file); err != nil {
		t.Errorf("golden: %v", err)
		return
	}
	check(t, file, got, *update)
}

// checkPlaced says why file is no place for a golden: it is absolute, or none of its folders, once cleaned, is
// testdata.
func checkPlaced(file string) error {
	if filepath.IsAbs(file) {
		return fmt.Errorf("%s is absolute: name a golden from the test's package folder", file)
	}
	if !slices.Contains(strings.Split(filepath.ToSlash(filepath.Dir(filepath.Clean(file))), "/"), "testdata") {
		return fmt.Errorf("%s is in no testdata folder", file)
	}
	return nil
}

// EncodeHex is m's deterministic encoding in hex, a value as a golden's line holds it: the same message always writes
// the same line. It fails t, and returns "", when m does not encode.
func EncodeHex(t testing.TB, m proto.Message) string {
	t.Helper()
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		t.Errorf("golden: %v", err)
		return ""
	}
	return hex.EncodeToString(b)
}

// check is Check, rewriting file when rewrite is set.
func check(t testing.TB, file string, got []byte, rewrite bool) {
	t.Helper()
	if form, ok := sink.FindSentinel(string(got)); ok {
		t.Errorf("golden: the output for %s holds content, the sentinel %s, and a golden is committed: hold the "+
			"test's output to no content (C21)", file, form)
		return
	}
	if rewrite {
		if err := write(file, got); err != nil {
			t.Errorf("golden: %v", err)
		}
		return
	}
	want, err := os.ReadFile(file)
	if err != nil {
		t.Errorf("golden: %v; write it with go test -run %s -update, and review it", err, t.Name())
		return
	}
	if !bytes.Equal(got, want) {
		line, held, wrote := differ(string(want), string(got))
		t.Errorf("golden: %s differs from the test's output at line %d, which it holds as %q and the test writes "+
			"as %q; rewrite it with go test -run %s -update, and review its diff", file, line, held, wrote, t.Name())
	}
}

// write replaces file with got through a file beside it, so a test reading file meanwhile, as a package's other tests
// may, reads the old bytes or the new, never a part. That file is new and this write's own (os.CreateTemp never opens
// a name that exists, so it follows no symlink and shares no file with another test's write), it gets the mode git
// checks a file out with, and it is removed when the write fails, so nothing is left to commit.
func write(file string, got []byte) (err error) {
	next, err := os.CreateTemp(filepath.Dir(file), "."+filepath.Base(file)+"-*")
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			err = errors.Join(err, os.Remove(next.Name()))
		}
	}()
	_, err = next.Write(got)
	if err = errors.Join(err, next.Close()); err != nil {
		return err
	}
	if err = os.Chmod(next.Name(), 0o644); err != nil {
		return err
	}
	return os.Rename(next.Name(), file)
}

// differ is the first line, from 1, at which want and got differ, and that line of each with its ending: empty in one
// that ends before it.
func differ(want, got string) (line int, inWant, inGot string) {
	w, g := strings.SplitAfter(want, "\n"), strings.SplitAfter(got, "\n")
	i := 0
	for i < len(w) && i < len(g) && w[i] == g[i] {
		i++
	}
	return i + 1, pickLine(w, i), pickLine(g, i)
}

// pickLine is lines[i], or empty past the end.
func pickLine(lines []string, i int) string {
	if i < len(lines) {
		return lines[i]
	}
	return ""
}
