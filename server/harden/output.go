package harden

import (
	"errors"
	"fmt"
	"log/slog"
	"os"

	"golang.org/x/sys/unix"

	"telephone.computer/shared/logging"
)

// dropped is the line the filter logs for each write to standard output or error that is not the logger's.
const dropped = "output to stdout or stderr dropped"

// RedirectOutput gives the logger standard error to itself, and sends whatever else writes to standard output or error
// to a filter that logs a constant line per read, with its size, never its text. What reaches those descriptors is text
// no analyzer reads: a dependency's fmt.Print, a library's warning, the runtime's own messages, a panic's value.
//
// The filter's pipe never blocks a writer: a write it has no room for is lost, so a crash that fills it still exits. A
// crash's traceback is lost to it whole, since the runtime stops every goroutine, the filter's too, before it prints;
// server/cmd/server's monitor, a second process, keeps the frames through debug.SetCrashOutput.
//
// It returns the file the logger writes to, and the filter, which reads until the process ends, to run once the logger
// exists. Call it first thing at boot, before anything writes to standard output or error.
func RedirectOutput() (logs *os.File, filter func(*slog.Logger), err error) {
	fd, err := unix.FcntlInt(uintptr(unix.Stderr), unix.F_DUPFD_CLOEXEC, 3)
	if err != nil {
		return nil, nil, fmt.Errorf("copy standard error for the log: %w", err)
	}
	logs = os.NewFile(uintptr(fd), "log")
	read, write, err := openPipe()
	if err != nil {
		return nil, nil, errors.Join(fmt.Errorf("make the filter's pipe: %w", err), logs.Close())
	}
	for _, std := range []int{unix.Stdout, unix.Stderr} {
		if err == nil {
			err = redirect(write, std)
		}
	}
	if err = errors.Join(err, unix.Close(write)); err != nil {
		return nil, nil, errors.Join(fmt.Errorf("send standard output and error to the filter: %w", err), logs.Close(),
			unix.Close(read))
	}
	r := os.NewFile(uintptr(read), "filter")
	return logs, func(logger *slog.Logger) { drop(r, logger) }, nil
}

// drop reads what r holds until it ends, logging the size of each read and nothing of its text.
func drop(r *os.File, logger *slog.Logger) {
	buf := make([]byte, 64<<10)
	for {
		n, err := r.Read(buf)
		if n > 0 {
			logger.Warn(dropped, logging.Attr.LogBytes(int64(n)))
		}
		if err != nil {
			return
		}
	}
}
