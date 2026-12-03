package harden

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"sync"
	"testing"

	"golang.org/x/sys/unix"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// After RedirectOutput, the logger's lines reach standard error as written, and what else writes to standard output or
// error reaches it only as a constant line with its size. RedirectOutput takes over the process's standard output and
// error, so the test runs alone, with standard error a pipe it reads, and puts both back before it ends.
func TestOutputLeavesStandardErrorToTheLogger(t *testing.T) {
	var saved [2]int
	for i, std := range []int{unix.Stdout, unix.Stderr} {
		fd, err := unix.FcntlInt(uintptr(std), unix.F_DUPFD_CLOEXEC, 3)
		if err != nil {
			t.Fatal(err)
		}
		saved[i] = fd
	}
	restore := sync.OnceValue(func() error {
		return errors.Join(redirect(saved[0], unix.Stdout), redirect(saved[1], unix.Stderr), unix.Close(saved[0]),
			unix.Close(saved[1]))
	})
	t.Cleanup(func() {
		if err := restore(); err != nil {
			t.Error(err)
		}
	})
	stderr, captured, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	log := sink.New(t)
	var copying sync.WaitGroup
	var copyErr error
	copying.Go(func() { _, copyErr = io.Copy(log, stderr) })
	if err := redirect(int(captured.Fd()), unix.Stderr); err != nil {
		t.Fatal(err)
	}

	logs, filter, err := RedirectOutput()
	if err != nil {
		t.Fatal(err)
	}
	var filtering sync.WaitGroup
	logger := logging.New(logs)
	filtering.Go(func() { filter(logger) })
	_, printed := fmt.Fprint(os.Stdout, sink.Sentinel)
	_, written := os.Stderr.WriteString(sink.Sentinel)
	logger.Info("serving")
	err = errors.Join(printed, written, restore()) // the filter's pipe has no writer left, so the filter ends
	filtering.Wait()
	err = errors.Join(err, logs.Close(), captured.Close())
	copying.Wait()
	if err = errors.Join(err, copyErr, stderr.Close()); err != nil {
		t.Fatal(err)
	}
	sink.Clean(t, log, sink.FormatLine(slog.LevelInfo, "serving")+"}",
		sink.FormatLine(slog.LevelWarn, dropped)+`,"bytes":`)
}
