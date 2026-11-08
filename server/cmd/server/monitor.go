package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"os/signal"
	"runtime/debug"
	"syscall"

	"telephone.computer/server/logging"
)

// The monitor is the process Fly starts, and the server its one child: the runtime freezes every goroutine of a
// crashing process before it prints the crash, so only another process can read it, and Fly's init stops the machine
// as soon as its own process ends, before an orphaned reader could send a report. This file is the only product code
// that starts a process (.golangci.yml's processes rule): the server's own binary, once.

// serving is the one argument the monitor starts the server with. Fly starts the binary without it, as the monitor.
const serving = "serve"

// crashFD is the descriptor the server's crash pipe is on: the first after standard error, where ExtraFiles puts it.
const crashFD = 3

// crashBytes bounds what the monitor keeps of a crash's output: its end, where the runtime prints the last goroutine,
// whose frames logging.Crash keeps. The runtime prints at most 100 frames of a goroutine, a few hundred bytes each.
// The start is where it prints a panic's value, which can be any length.
const crashBytes = 256 << 10

// keepCrashes has the runtime print a crash to f, the crash pipe, as well as to standard error, which harden.Output
// drops. The pipe stays blocking (SetCrashOutput makes it so, through f.Fd()): the runtime writes a frame's name, each
// argument word and a value's every indent apart, and a pipe that dropped the writes it had no room for could leave an
// argument list as a frame, or a value's line unindented. A full pipe waits instead for the monitor, which reads it to
// its end and does nothing else; were the monitor gone, the write would fail at once, the pipe having no reader. Each
// line of a value the runtime prints is indented, so none can forge the header of a goroutine whose frames
// logging.Crash keeps.
func keepCrashes(f *os.File) error {
	return errors.Join(debug.SetCrashOutput(f, debug.CrashOptions{}), f.Close())
}

// watch runs the server, the monitor's own binary with args, its standard error stderr and its crash pipe on crashFD,
// and returns the code it ended with, which is 128 and the signal's number when a signal ended it, as a shell reports
// it. The binary is the file the kernel ran as the monitor, never one its name would find on PATH. Until the server
// ends, watch sends it each stop signal the monitor gets: Fly signals its own process alone. Once the server has
// ended, watch logs what the runtime printed to the crash pipe, if anything, through logging.Crash; a server that does
// not crash prints nothing there. The server's environment is the monitor's, every secret included.
func watch(ctx context.Context, args []string, stderr *os.File, logger *slog.Logger) (code int, err error) {
	binary, err := os.Executable()
	if err != nil {
		return 1, err
	}
	read, write, err := os.Pipe()
	if err != nil {
		return 1, err
	}
	defer func() { err = errors.Join(err, read.Close()) }()
	server := exec.CommandContext(ctx, binary, args...)
	server.Stderr, server.ExtraFiles = stderr, []*os.File{write}
	stops := make(chan os.Signal, 1)
	signal.Notify(stops, syscall.SIGTERM, os.Interrupt)
	defer signal.Stop(stops)
	if err := server.Start(); err != nil {
		return 1, errors.Join(err, write.Close())
	}
	// Then the server holds the pipe's only write end, so the pipe ends with the server: close(2) frees the descriptor
	// even when it fails.
	closed := write.Close()
	done := make(chan struct{})
	defer close(done)
	go func() {
		for {
			select {
			case s := <-stops:
				if err := server.Process.Signal(s); err != nil && !errors.Is(err, os.ErrProcessDone) {
					logger.Warn("stop signal not passed on", logging.Attr.Err(err))
				}
			case <-done:
				return
			}
		}
	}()
	output, readErr := tail(read)
	err = errors.Join(closed, readErr)
	var exit *exec.ExitError
	if waitErr := server.Wait(); waitErr != nil && !errors.As(waitErr, &exit) {
		return 1, errors.Join(err, waitErr)
	}
	if len(output) > 0 {
		logging.Crash(logger, output)
	}
	if status, ok := server.ProcessState.Sys().(syscall.WaitStatus); ok && status.Signaled() {
		return 128 + int(status.Signal()), err
	}
	return server.ProcessState.ExitCode(), err
}

// tail reads r to its end and returns its last crashBytes.
func tail(r io.Reader) ([]byte, error) {
	buf := make([]byte, 0, 2*crashBytes)
	for {
		if len(buf) == cap(buf) {
			buf = append(buf[:0], buf[len(buf)-crashBytes:]...)
		}
		n, err := r.Read(buf[len(buf):cap(buf)])
		buf = buf[:len(buf)+n]
		if errors.Is(err, io.EOF) {
			return buf[max(0, len(buf)-crashBytes):], nil
		} else if err != nil {
			return nil, err
		}
	}
}
