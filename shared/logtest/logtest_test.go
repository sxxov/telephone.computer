package logtest

import (
	"fmt"
	"log"
	"log/slog"
	"strings"
	"sync"
	"testing"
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
