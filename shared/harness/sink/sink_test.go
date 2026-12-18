package sink

import (
	"encoding/base64"
	"fmt"
	"io"
	"log"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func isClosed(seen <-chan struct{}) bool {
	select {
	case <-seen:
		return true
	default:
		return false
	}
}

func TestWatchClosesOnceThePhraseIsWritten(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		writes []string
		seen   bool
	}{
		"in one write":          {writes: []string{"gate: waiting for the lock\n"}, seen: true},
		"across two writes":     {writes: []string{"gate: waiting for ", "the lock\n"}, seen: true},
		"among other lines":     {writes: []string{"one\n", "waiting for the lock\n", "two\n"}, seen: true},
		"never":                 {writes: []string{"waiting for the key\n"}, seen: false},
		"before anything wrote": {seen: false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var w Writer
			before := w.Watch("waiting for the lock")
			for _, s := range tc.writes {
				if _, err := w.Write([]byte(s)); err != nil {
					t.Fatal(err)
				}
			}
			after := w.Watch("waiting for the lock")
			if isClosed(before) != tc.seen || isClosed(after) != tc.seen {
				t.Errorf("seen when asked before %t, after %t; want %t", isClosed(before), isClosed(after), tc.seen)
			}
			if got := w.String(); got != strings.Join(tc.writes, "") {
				t.Errorf("String = %q; want every write, in order", got)
			}
		})
	}
}

// A server's ErrorLog and a slog handler write from their goroutines while the test waits on and reads the text.
func TestEveryGoroutinesWriteIsKept(t *testing.T) {
	t.Parallel()
	var w Writer
	errorLog, logger := log.New(&w, "", 0), slog.New(slog.NewTextHandler(&w, nil))
	last := w.Watch("slog 99")
	var writers sync.WaitGroup
	for i := range 100 {
		writers.Go(func() { errorLog.Printf("errorlog %d", i) })
		writers.Go(func() { logger.Info(fmt.Sprintf("slog %d", i)) })
		_ = w.String()
	}
	<-last
	writers.Wait()
	if lines := strings.Count(w.String(), "\n"); lines != 200 {
		t.Errorf("kept %d lines of 200", lines)
	}
}

func logValue[H slog.Handler](handler func(io.Writer, *slog.HandlerOptions) H, value any) string {
	var w Writer
	slog.New(handler(&w, nil)).Info("served", "body", value)
	return w.String()
}

// printValue returns what a log.Logger writes for one Printf.
func printValue(format string, args ...any) string {
	var w Writer
	log.New(&w, "", 0).Printf(format, args...)
	return w.String()
}

// joinCommas writes each byte in decimal, a comma between them, as a JSON array of numbers holds them.
func joinCommas(data []byte) string {
	numbers := make([]string, len(data))
	for i, b := range data {
		numbers[i] = strconv.Itoa(int(b))
	}
	return "[" + strings.Join(numbers, ",") + "]"
}

func TestFindSentinelFindsItInEveryForm(t *testing.T) {
	t.Parallel()
	body := []byte("text=" + Sentinel)
	for name, tc := range map[string]struct {
		text  string
		holds bool
	}{
		"as is":                                 {logValue(slog.NewTextHandler, Sentinel), true},
		"slog's text of its bytes":              {logValue(slog.NewTextHandler, body), true},
		"slog's JSON of its bytes, from 0":      {logValue(slog.NewJSONHandler, []byte(Sentinel)), true},
		"slog's JSON of its bytes, from 1":      {logValue(slog.NewJSONHandler, []byte("a"+Sentinel)), true},
		"slog's JSON of its bytes, from 2":      {logValue(slog.NewJSONHandler, []byte("ab"+Sentinel)), true},
		"URL-safe base64":                       {base64.RawURLEncoding.EncodeToString([]byte("a" + Sentinel)), true},
		"hex":                                   {fmt.Sprintf("%x", "ab"+Sentinel), true},
		"upper-case hex":                        {fmt.Sprintf("%X", Sentinel), true},
		"spaced hex":                            {printValue("% x", body), true},
		"spaced upper-case hex":                 {printValue("% X", body), true},
		"its bytes in a log line, as %v prints": {printValue("bad body %v", body), true},
		"its bytes padded, as %-12v prints":     {printValue("%-12v", body), true},
		"its bytes in an error, as %v prints":   {fmt.Errorf("decode %v: %w", body, io.EOF).Error(), true},
		"a struct holding its bytes, as %+v":    {printValue("%+v", struct{ Body []byte }{body}), true},
		"its bytes as %#v prints":               {printValue("%#v", body), true},
		"its bytes as % #x prints":              {printValue("% #x", body), true},
		"its bytes as %c prints":                {printValue("%c", body), true},
		"its bytes as %o prints":                {printValue("%o", body), true},
		"its bytes as %U prints":                {printValue("%U", body), true},
		"its bytes as %b prints":                {printValue("%b", body), true},
		"its bytes as %#o prints":               {printValue("%#o", body), true},
		"its bytes as %O prints":                {printValue("%O", body), true},
		"its bytes as %#b prints":               {printValue("%#b", body), true},
		"its bytes as %#U prints":               {printValue("%#U", body), true},
		"its bytes as comma-separated decimals": {joinCommas(body), true},
		"a lower-cased preview":                 {strings.ToLower(Sentinel[:16]), true},
		"an upper-cased preview":                {strings.ToUpper(Sentinel[4:20]), true},
		"a truncated preview":                   {logValue(slog.NewTextHandler, Sentinel[:window]+"…"), true},
		"a run from the middle":                 {logValue(slog.NewTextHandler, Sentinel[9:9+window]), true},
		"base64 of a truncated preview":         {logValue(slog.NewJSONHandler, []byte("ab"+Sentinel[:window])), true},
		"a line without it":                     {logValue(slog.NewTextHandler, "the memory was not made"), false},
		"a run one byte shorter than a window":  {logValue(slog.NewTextHandler, Sentinel[:window-1]), false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if form, holds := FindSentinel(tc.text); holds != tc.holds {
				t.Errorf("FindSentinel(%s) = %q, %t; want %t", tc.text, form, holds, tc.holds)
			}
		})
	}
}

// FindSentinelInFile finds the sentinel among a file's bytes as FindSentinel finds it in text, and in no file that does
// not exist.
func TestFindSentinelInFileReadsTheFilesBytes(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	for name, tc := range map[string]struct {
		bytes []byte // nil for no file
		holds bool
	}{
		"a page holding it":     {append(make([]byte, 4096), Sentinel...), true},
		"a page of zeros":       {make([]byte, 4096), false},
		"a file that is absent": {nil, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(dir, name)
			if tc.bytes != nil {
				if err := os.WriteFile(path, tc.bytes, 0o600); err != nil {
					t.Fatal(err)
				}
			}
			if form, holds, err := FindSentinelInFile(path); err != nil || holds != tc.holds {
				t.Errorf("FindSentinelInFile = %q, %t, %v; want %t", form, holds, err, tc.holds)
			}
		})
	}
}

// Clean waits for the lines that prove the code under test writes to w: here, one logged a second after it is called.
func TestCleanWaitsForTheLinesThatProveItsSink(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		w := New(t)
		go func() {
			time.Sleep(time.Second)
			slog.New(slog.NewTextHandler(w, nil)).Info("served")
		}()
		start := time.Now()
		Clean(t, w, "msg=served")
		if waited := time.Since(start); waited != time.Second {
			t.Errorf("Clean returned after %v; want it to wait the second until the line", waited)
		}
	})
}

// stopping is a T whose Fatalf, as a test's own does, ends the goroutine that calls it once it has kept the report.
type stopping struct{ T }

func (t *stopping) Fatalf(format string, args ...any) {
	t.Errorf(format, args...)
	runtime.Goexit()
}

// The bound counts on the clock the -timeout alarm counts on, and ends no later than it: a machine that sleeps through
// a run stops both, so a wait the alarm still allows is never ended early. Time.String shows the monotonic reading.
func TestTheDeadlineIsTheAlarmsAndComesNoLaterThanIt(t *testing.T) {
	t.Parallel()
	alarm, ok := t.Deadline()
	deadline, found := readDeadline()
	if found != ok {
		t.Fatalf("readDeadline found a deadline: %v; testing.T's Deadline found one: %v", found, ok)
	}
	if !ok {
		t.Skip("the run has no -timeout")
	}
	if deadline.After(alarm) {
		t.Errorf("readDeadline is %v; want no later than the alarm's %v", deadline, alarm)
	}
	if !strings.Contains(deadline.String(), " m=") {
		t.Errorf("readDeadline is %v, by the wall clock alone; want the monotonic reading the alarm counts on", deadline)
	}
}

// A line that never comes fails the test that waits for it, naming the line, before the -timeout alarm, which would
// name none: here the second of two lines, in a bubble whose clock jumps to the bound once nothing else can run.
func TestAwaitFailsALineThatNeverComesBeforeTheDeadline(t *testing.T) {
	t.Parallel()
	deadline, ok := readDeadline()
	if !ok {
		t.Skip("the run has no -timeout to bound the wait by")
	}
	synctest.Test(t, func(t *testing.T) {
		test, w := &stopping{T{TB: t}}, &Writer{}
		slog.New(slog.NewTextHandler(w, nil)).Info("served")
		start, left := time.Now(), time.Until(deadline)
		waited := make(chan struct{})
		go func() {
			defer close(waited)
			Await(test, w, "msg=served", "msg=never written")
		}()
		<-waited
		if got := test.End(); len(got) != 1 || !strings.Contains(got[0], "the log never held msg=never written,") {
			t.Errorf("failed with %q; want the line that never came", got)
		}
		if waited := time.Since(start); waited != left/2 {
			t.Errorf("Await failed after %v; want half the %v the test had left", waited, left)
		}
	})
}

// FormatLine is what slog's JSON handler writes for a line's level and message, whatever the message holds: quotes, a
// backslash, HTML's <, > and &, a control character and letters beyond ASCII; and at a level between slog's names.
func TestFormatLineIsWhatSlogsJSONHandlerWrites(t *testing.T) {
	t.Parallel()
	const msg = "a \"quoted\" \\ <b> & c\n\x01 é 中"
	for _, level := range []slog.Level{slog.LevelDebug, slog.LevelInfo, slog.LevelWarn, slog.LevelError, slog.LevelError + 2} {
		var w Writer
		slog.New(slog.NewJSONHandler(&w, &slog.HandlerOptions{Level: slog.LevelDebug})).Log(t.Context(), level, msg)
		if line := FormatLine(level, msg); !strings.Contains(w.String(), line+"}") {
			t.Errorf("FormatLine(%v) = %s; slog wrote %s", level, line, w.String())
		}
	}
}

// Clean fails the test once, quoting only the lines that hold the sentinel, whether the log holds it at Clean or the
// server writes it as it closes, in a cleanup made after the log.
func TestCleanFailsALogThatEverHoldsTheSentinel(t *testing.T) {
	t.Parallel()
	other := logValue(slog.NewTextHandler, "the memory was not made")
	for name, tc := range map[string]struct {
		before, closing string // written before Clean, and by the server as it closes, each followed by a clean line
		want            string // what the test fails with, or "" when it passes
	}{
		"a clean log":       {},
		"held before Clean": {before: logValue(slog.NewJSONHandler, []byte(Sentinel)), want: "the log holds the sentinel, in base64"},
		"written as the server closes": {
			closing: logValue(slog.NewTextHandler, Sentinel), want: "the log holds the sentinel when the test ends, as is",
		},
		"held before Clean and written again as the server closes": {
			before: logValue(slog.NewJSONHandler, []byte(Sentinel)), closing: logValue(slog.NewTextHandler, Sentinel),
			want: "the log holds the sentinel, in base64",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			test := &T{TB: t}
			w := New(test)
			write := func(text string) {
				if _, err := w.Write([]byte(text + other)); err != nil {
					t.Error(err)
				}
			}
			write(tc.before)
			test.Cleanup(func() { write(tc.closing) }) // the server's Close, made after the log
			Clean(test, w, "msg=served")
			got := test.End()
			if tc.want == "" && len(got) != 0 || tc.want != "" && (len(got) != 1 || !strings.Contains(got[0], tc.want)) {
				t.Errorf("failed with %q; want %q", got, tc.want)
			}
			if len(got) == 1 && strings.Contains(got[0], "the memory was not made") {
				t.Errorf("failed with %q; want only the line that holds the sentinel", got)
			}
		})
	}
}

// redacted prints as a sensitive value does, whatever it holds.
type redacted string

func (redacted) Format(state fmt.State, _ rune) { _, _ = io.WriteString(state, "[redacted]") }

// CheckPrinted fails a value that prints the sentinel, once for its printing and once for the log line of the error made
// around it, and passes one that prints redacted.
func TestCheckPrintedFailsAValueThatPrintsTheSentinel(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		value any
		want  []string
	}{
		"redacted": {value: struct{ Text redacted }{redacted(Sentinel)}},
		"plain": {value: struct{ Text string }{Sentinel},
			want: []string{"printed, the value holds the sentinel, as is", "the log holds the sentinel, as is"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			test := &T{TB: t}
			w := New(test)
			logger := slog.New(slog.NewJSONHandler(w, nil))
			CheckPrinted(test, w, tc.value, "it was kept", func(err error) { logger.Error("it was kept", "err", err) })
			got := test.End()
			if len(got) != len(tc.want) {
				t.Fatalf("failed with %q; want %q", got, tc.want)
			}
			for i, want := range tc.want {
				if !strings.Contains(got[i], want) {
					t.Errorf("failed with %q; want %q", got, tc.want)
				}
			}
		})
	}
}

// A log Clean checks is made by New, which checks it again when the test ends: Clean fails a zero Writer, at once.
func TestCleanNeedsALogMadeByNew(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		test := &T{TB: t}
		Clean(test, &Writer{}, "msg=served")
		if got := test.End(); len(got) != 1 || !strings.Contains(got[0], "a log made by New") {
			t.Errorf("failed with %q; want a log made by New", got)
		}
	})
}
