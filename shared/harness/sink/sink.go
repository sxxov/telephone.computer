// Package sink captures what the code under test logs or prints, from every goroutine, and holds the content sentinel:
// a boundary's test sends the sentinel as content, then proves it reaches neither the response (FindSentinel) nor the
// log (New and Clean), in any form (C21).
//
// T is the test that a harness piece fails in the harness's own tests, or that a run that must fail fails, such as an
// analyzer's run through analysistest.Run: hand it over in place of the test, and read what was reported, and when,
// from End.
package sink

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Sentinel stands for a user's raw content in a test: send it where content goes, and assert that no response, log
// line or error holds it. It is random letters and digits, so JSON, URL and shell quoting leave it as it is, and no
// run of it as long as window turns up in a log by chance.
const Sentinel = "Qx7Vb2Lm9Rz4Tk8Wn5Hy3Jd6Pf1Gs0Ac"

// window is the shortest run of the sentinel FindSentinel finds, as a truncated preview of the content would hold it.
const window = 12

// encoded is one form of a run of the sentinel. A folded form is written as squeeze leaves text, and found in text
// squeezed; any other is found in the text as it is.
type encoded struct {
	name, text string
	folded     bool
}

// forms are each window-long run of the sentinel in every form FindSentinel finds: as is, in hex, and byte by byte as
// fmt's verbs print a byte slice (hex, decimal, octal, binary, %c, %U and %#U), in any case and with any separators;
// and in base64, standard and URL-safe, at each of the three alignments a base64 stream may give it, as the full groups
// of three bytes the run holds from that alignment on.
var forms = sync.OnceValue(func() []encoded {
	var out []encoded
	for i := 0; i+window <= len(Sentinel); i++ {
		run := []byte(Sentinel[i : i+window])
		at := fmt.Sprintf(", bytes %d to %d of it", i, i+window)
		bytewise := func(format string) string {
			words := make([]string, len(run))
			for j, b := range run {
				words[j] = fmt.Sprintf(format, slices.Repeat([]any{b}, strings.Count(format, "%"))...)
			}
			return squeeze(strings.Join(words, " "))
		}
		out = append(out,
			encoded{"as is" + at, squeeze(string(run)), true},
			encoded{"in hex" + at, squeeze(hex.EncodeToString(run)), true},
			encoded{"in hex, byte by byte" + at, bytewise("%02x"), true},
			encoded{"in decimal, byte by byte" + at, bytewise("%d"), true},
			encoded{"in octal, byte by byte" + at, bytewise("%o"), true},
			encoded{"in binary, byte by byte" + at, bytewise("%b"), true},
			encoded{"as %c prints bytes" + at, bytewise("%c"), true},
			encoded{"as %U prints bytes" + at, bytewise("u %04x"), true},
			encoded{"as %#U prints bytes" + at, bytewise("u %04x %c"), true})
		for skip := range 3 {
			aligned, from := run[skip:skip+(window-skip)/3*3], fmt.Sprintf(" from byte %d%s", skip, at)
			out = append(out, encoded{"in base64" + from, base64.StdEncoding.EncodeToString(aligned), false},
				encoded{"in URL-safe base64" + from, base64.URLEncoding.EncodeToString(aligned), false})
		}
	}
	return out
})

// squeeze is text lower-cased, with every run of characters that are not ASCII letters or digits made one space and
// the base prefix that starts a word dropped (0x, 0o, 0b, or the 0 of %#o): so no width, separator, bracket or prefix
// fmt writes between a form's bytes, such as %-12v's padding, %#v's commas, % #x's 0x or %O's 0o, hides it. The folded
// forms are squeezed the same way, so a word that only starts with 0 still matches.
func squeeze(text string) string {
	words := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return (r < 'a' || r > 'z') && (r < '0' || r > '9')
	})
	for i, word := range words {
		switch {
		case len(word) > 2 && (strings.HasPrefix(word, "0x") || strings.HasPrefix(word, "0o") || strings.HasPrefix(word, "0b")):
			words[i] = word[2:]
		case len(word) > 1 && word[0] == '0':
			words[i] = word[1:]
		}
	}
	return strings.Join(words, " ")
}

// FindSentinel checks fragments because logs or error reports may keep only a preview.
func FindSentinel(text string) (form string, ok bool) {
	squeezed := squeeze(text)
	for _, f := range forms() {
		if f.folded && strings.Contains(squeezed, f.text) || !f.folded && strings.Contains(text, f.text) {
			return f.name, true
		}
	}
	return "", false
}

// FindSentinelInFile reports whether the file at path holds the sentinel, and in which form, as FindSentinel finds it
// in the file's bytes: a database's, or its WAL's, after a delete. No file holds nothing.
func FindSentinelInFile(path string) (form string, ok bool, err error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", false, nil
	} else if err != nil {
		return "", false, err
	}
	form, ok = FindSentinel(string(b))
	return form, ok, nil
}

// FindSentinelInDatabase reports whether the SQLite database at path, or its WAL beside it, holds the sentinel, as
// FindSentinelInFile finds it in each. No database holds nothing.
func FindSentinelInDatabase(path string) (ok bool, err error) {
	for _, file := range []string{path, path + "-wal"} {
		if _, ok, err = FindSentinelInFile(file); ok || err != nil {
			return ok, err
		}
	}
	return false, nil
}

// New returns a Writer for the log of the code under test, which t checks for the sentinel when it ends. Make it before
// the server under test: a test's cleanups run last first, so the check runs after the server's own, such as its
// Close, once its goroutines have returned and nothing writes to the log.
func New(t testing.TB) *Writer {
	t.Helper()
	w := &Writer{checked: true}
	t.Cleanup(func() { clean(t, w, "the log holds the sentinel when the test ends") })
	return w
}

// Clean fails t if w, made by New, holds the sentinel in any form FindSentinel finds. It first waits, as Await does,
// until w holds line and each of more, lines the code under test logs on its way, which prove w is the sink it writes
// to: a log no line proves could be anyone's. When the code under test must write nothing, the line may come from the
// server it runs in, as the codec test's does from net/http, which logs a TLS handshake error to its ErrorLog. New's
// check, when t ends, covers what the code writes after Clean.
func Clean(t testing.TB, w *Writer, line string, more ...string) {
	t.Helper()
	if !w.checked {
		t.Error("sink: Clean needs a log made by New, which checks it again when the test ends")
		return
	}
	Await(t, w, line, more...)
	clean(t, w, "the log holds the sentinel")
}

// Await waits until w holds line, then each of more. A line that has not come once half the time t has left has
// passed fails t, naming it, and stops it: the -timeout alarm that would end the wait instead panics with the name of
// the running test alone, and drops what it reported. A wait for a log line is never a run's long pole, so the other
// half is left to t's cleanups, such as its server's Close, and to the package's other tests. A run with -timeout=0
// waits as long as it takes. In a synctest bubble, whose clock jumps to the bound once every goroutine in it waits, a
// line never written fails at once.
func Await(t testing.TB, w *Writer, line string, more ...string) {
	t.Helper()
	var bound <-chan time.Time
	if deadline, ok := readDeadline(); ok {
		timer := time.NewTimer(time.Until(deadline) / 2)
		defer timer.Stop()
		bound = timer.C
	}
	for _, l := range append([]string{line}, more...) {
		select {
		case <-w.Watch(l):
		case <-bound:
			t.Fatalf("sink: the log never held %s, with half the time the test had left gone", l)
		}
	}
}

// started is when the test binary started, with its monotonic reading: the -timeout alarm counts on that clock, which
// stops while the machine sleeps, so a bound counted on the wall clock would end a wait the alarm still allows. Every
// package's init runs before the alarm starts, so a deadline counted from it comes a little early.
var started = time.Now()

// readDeadline is when the test binary's -timeout alarm goes off, at or a little before testing.T's Deadline, if it has
// one. It is read from the flag, not from Deadline, which panics in a synctest bubble's test and which testing.TB lacks.
func readDeadline() (deadline time.Time, ok bool) {
	f := flag.Lookup("test.timeout")
	if f == nil {
		return time.Time{}, false
	}
	timeout, ok := f.Value.(flag.Getter).Get().(time.Duration)
	if !ok || timeout <= 0 {
		return time.Time{}, false
	}
	return started.Add(timeout), true
}

// CheckPrinted fails t if v, a value the code under test hands on, holds the sentinel printed by fmt's verbs or in the
// text of an error made around it, and Cleans w once logErr has logged that error to it as line. logErr logs through
// the product's logger, which sink cannot import: shared/logging's own tests import sink.
func CheckPrinted(t testing.TB, w *Writer, v any, line string, logErr func(err error)) {
	t.Helper()
	kept := fmt.Errorf("keep %+v: %w", v, context.Canceled)
	if form, held := FindSentinel(fmt.Sprintf("%v %+v %#v %v", v, v, v, kept)); held {
		t.Errorf("sink: printed, the value holds the sentinel, %s", form)
	}
	logErr(kept)
	Clean(t, w, line)
}

// clean fails t if w holds the sentinel, once for w: quoting the lines that hold it, or the whole log when it spans
// lines.
func clean(t testing.TB, w *Writer, problem string) {
	t.Helper()
	text := w.String()
	form, ok := FindSentinel(text)
	if !ok || w.reported.Swap(true) {
		return
	}
	var holding strings.Builder
	for line := range strings.Lines(text) {
		if _, ok := FindSentinel(line); ok {
			holding.WriteString(line)
		}
	}
	if holding.Len() == 0 {
		holding.WriteString(text)
	}
	t.Errorf("sink: %s, %s, in:\n%s", problem, form, strings.TrimSuffix(holding.String(), "\n"))
}

// FormatLine gives Clean and Watch a fragment that can match a record with or without attributes.
func FormatLine(level slog.Level, msg string) string {
	var line strings.Builder
	// The logging analyzer requires a constant record message. Substitute the expected text during JSON rendering.
	handler := slog.NewJSONHandler(&line, &slog.HandlerOptions{ReplaceAttr: func(_ []string, attr slog.Attr) slog.Attr {
		if attr.Key == slog.MessageKey {
			attr.Value = slog.StringValue(msg)
		}
		return attr
	}})
	if err := handler.Handle(context.Background(), slog.Record{Level: level}); err != nil {
		panic(err) // strings.Builder accepts every write
	}
	return strings.TrimSuffix(strings.TrimPrefix(line.String(), "{"), "}\n")
}

// Writer keeps everything written to it, from any goroutine: a server's ErrorLog (log.New), a slog handler's output,
// or a command's. Its zero value is ready to use, for output a test reads with Watch and String; a log Clean checks is
// made by New.
type Writer struct {
	mu       sync.Mutex
	text     strings.Builder
	waiting  []wait
	checked  bool        // made by New, which checks it when the test ends
	reported atomic.Bool // the test failed with the sentinel in it
}

type wait struct {
	phrase string
	seen   chan struct{}
}

// Write keeps p, and closes the channel of each phrase that Watch waits for and the text now holds.
func (w *Writer) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	n, err := w.text.Write(p)
	text := w.text.String()
	w.waiting = slices.DeleteFunc(w.waiting, func(x wait) bool {
		if strings.Contains(text, x.phrase) {
			close(x.seen)
			return true
		}
		return false
	})
	return n, err
}

func (w *Writer) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.text.String()
}

// T is the test a harness piece fails, in the harness's own tests, or a run that must fail, such as an analyzer's
// through analysistest.Run, whose Testing it is: it keeps what is reported through Error or Errorf instead of
// failing, and holds its cleanups until End. Every other method is the embedded test's.
type T struct {
	testing.TB
	mu       sync.Mutex
	errors   []string
	cleanups []func()
}

// Helper does nothing: the lines T keeps are the piece's.
func (t *T) Helper() {}

// Error keeps its arguments, as fmt.Sprintln does without the newline.
func (t *T) Error(args ...any) { t.keep(strings.TrimSuffix(fmt.Sprintln(args...), "\n")) }

func (t *T) Errorf(format string, args ...any) { t.keep(fmt.Sprintf(format, args...)) }

func (t *T) keep(message string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.errors = append(t.errors, message)
}

// Cleanup holds f until End.
func (t *T) Cleanup(f func()) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.cleanups = append(t.cleanups, f)
}

// End runs the cleanups, last first, as a test's end does, and returns everything reported, in order.
func (t *T) End() []string {
	t.mu.Lock()
	cleanups := t.cleanups
	t.mu.Unlock()
	for _, f := range slices.Backward(cleanups) {
		f()
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	return slices.Clone(t.errors)
}

// Watch returns a channel that is closed once phrase has been written, at once if it already has been, even across
// two writes.
func (w *Writer) Watch(phrase string) <-chan struct{} {
	w.mu.Lock()
	defer w.mu.Unlock()
	seen := make(chan struct{})
	if strings.Contains(w.text.String(), phrase) {
		close(seen)
	} else {
		w.waiting = append(w.waiting, wait{phrase, seen})
	}
	return seen
}
