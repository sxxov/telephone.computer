package logtest

import (
	"encoding/base64"
	"fmt"
	"io"
	"log"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func closed(seen <-chan struct{}) bool {
	select {
	case <-seen:
		return true
	default:
		return false
	}
}

func TestSeenClosesOnceThePhraseIsWritten(t *testing.T) {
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
			before := w.Seen("waiting for the lock")
			for _, s := range tc.writes {
				if _, err := w.Write([]byte(s)); err != nil {
					t.Fatal(err)
				}
			}
			after := w.Seen("waiting for the lock")
			if closed(before) != tc.seen || closed(after) != tc.seen {
				t.Errorf("seen when asked before %t, after %t; want %t", closed(before), closed(after), tc.seen)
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
	last := w.Seen("slog 99")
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

func textLog(w io.Writer) slog.Handler { return slog.NewTextHandler(w, nil) }

func jsonLog(w io.Writer) slog.Handler { return slog.NewJSONHandler(w, nil) }

// logged returns what a slog handler writes for one record holding value.
func logged(handler func(io.Writer) slog.Handler, value any) string {
	var w Writer
	slog.New(handler(&w)).Info("served", "body", value)
	return w.String()
}

// printed returns what a log.Logger writes for one Printf.
func printed(format string, args ...any) string {
	var w Writer
	log.New(&w, "", 0).Printf(format, args...)
	return w.String()
}

// commaSeparated writes each byte in decimal, a comma between them, as a JSON array of numbers holds them.
func commaSeparated(data []byte) string {
	numbers := make([]string, len(data))
	for i, b := range data {
		numbers[i] = strconv.Itoa(int(b))
	}
	return "[" + strings.Join(numbers, ",") + "]"
}

func TestHoldsFindsTheSentinelInEveryForm(t *testing.T) {
	t.Parallel()
	body := []byte("text=" + Sentinel)
	for name, tc := range map[string]struct {
		text  string
		holds bool
	}{
		"as is":                                 {logged(textLog, Sentinel), true},
		"slog's text of its bytes":              {logged(textLog, body), true},
		"slog's JSON of its bytes, from 0":      {logged(jsonLog, []byte(Sentinel)), true},
		"slog's JSON of its bytes, from 1":      {logged(jsonLog, []byte("a"+Sentinel)), true},
		"slog's JSON of its bytes, from 2":      {logged(jsonLog, []byte("ab"+Sentinel)), true},
		"URL-safe base64":                       {base64.RawURLEncoding.EncodeToString([]byte("a" + Sentinel)), true},
		"hex":                                   {fmt.Sprintf("%x", "ab"+Sentinel), true},
		"upper-case hex":                        {fmt.Sprintf("%X", Sentinel), true},
		"spaced hex":                            {printed("% x", body), true},
		"spaced upper-case hex":                 {printed("% X", body), true},
		"its bytes in a log line, as %v prints": {printed("bad body %v", body), true},
		"its bytes padded, as %-12v prints":     {printed("%-12v", body), true},
		"its bytes in an error, as %v prints":   {fmt.Errorf("decode %v: %w", body, io.EOF).Error(), true},
		"a struct holding its bytes, as %+v":    {printed("%+v", struct{ Body []byte }{body}), true},
		"its bytes as %#v prints":               {printed("%#v", body), true},
		"its bytes as % #x prints":              {printed("% #x", body), true},
		"its bytes as %c prints":                {printed("%c", body), true},
		"its bytes as %o prints":                {printed("%o", body), true},
		"its bytes as %U prints":                {printed("%U", body), true},
		"its bytes as %b prints":                {printed("%b", body), true},
		"its bytes as %#o prints":               {printed("%#o", body), true},
		"its bytes as %O prints":                {printed("%O", body), true},
		"its bytes as %#b prints":               {printed("%#b", body), true},
		"its bytes as %#U prints":               {printed("%#U", body), true},
		"its bytes as comma-separated decimals": {commaSeparated(body), true},
		"a lower-cased preview":                 {strings.ToLower(Sentinel[:16]), true},
		"an upper-cased preview":                {strings.ToUpper(Sentinel[4:20]), true},
		"a truncated preview":                   {logged(textLog, Sentinel[:window]+"…"), true},
		"a run from the middle":                 {logged(textLog, Sentinel[9:9+window]), true},
		"base64 of a truncated preview":         {logged(jsonLog, []byte("ab"+Sentinel[:window])), true},
		"a line without it":                     {logged(textLog, "the memory was not made"), false},
		"a run one byte shorter than a window":  {logged(textLog, Sentinel[:window-1]), false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if form, holds := Holds(tc.text); holds != tc.holds {
				t.Errorf("Holds(%s) = %q, %t; want %t", tc.text, form, holds, tc.holds)
			}
		})
	}
}

// FileHolds finds the sentinel among a file's bytes as Holds finds it in text, and in no file that does not exist.
func TestFileHoldsReadsTheFilesBytes(t *testing.T) {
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
			if form, holds, err := FileHolds(path); err != nil || holds != tc.holds {
				t.Errorf("FileHolds = %q, %t, %v; want %t", form, holds, err, tc.holds)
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
			slog.New(textLog(w)).Info("served")
		}()
		start := time.Now()
		Clean(t, w, "msg=served")
		if waited := time.Since(start); waited != time.Second {
			t.Errorf("Clean returned after %v; want it to wait the second until the line", waited)
		}
	})
}

// Line is what slog's JSON handler writes for a line's level and message, whatever the message holds: quotes, a
// backslash, HTML's <, > and &, a control character and letters beyond ASCII; and at a level between slog's names.
func TestLineIsWhatSlogsJSONHandlerWrites(t *testing.T) {
	t.Parallel()
	const msg = "a \"quoted\" \\ <b> & c\n\x01 é 中"
	for _, level := range []slog.Level{slog.LevelDebug, slog.LevelInfo, slog.LevelWarn, slog.LevelError, slog.LevelError + 2} {
		var w Writer
		slog.New(slog.NewJSONHandler(&w, &slog.HandlerOptions{Level: slog.LevelDebug})).Log(t.Context(), level, msg)
		if line := Line(level, msg); !strings.Contains(w.String(), line+"}") {
			t.Errorf("Line(%v) = %s; slog wrote %s", level, line, w.String())
		}
	}
}

// Clean fails the test once, quoting only the lines that hold the sentinel, whether the log holds it at Clean or the
// server writes it as it closes, in a cleanup made after the log.
func TestCleanFailsALogThatEverHoldsTheSentinel(t *testing.T) {
	t.Parallel()
	other := logged(textLog, "the memory was not made")
	for name, tc := range map[string]struct {
		before, closing string // written before Clean, and by the server as it closes, each followed by a clean line
		want            string // what the test fails with, or "" when it passes
	}{
		"a clean log":       {},
		"held before Clean": {before: logged(jsonLog, []byte(Sentinel)), want: "the log holds the sentinel, in base64"},
		"written as the server closes": {
			closing: logged(textLog, Sentinel), want: "the log holds the sentinel when the test ends, as is",
		},
		"held before Clean and written again as the server closes": {
			before: logged(jsonLog, []byte(Sentinel)), closing: logged(textLog, Sentinel),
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
