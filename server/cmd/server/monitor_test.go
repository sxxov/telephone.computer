package main

import (
	"context"
	"errors"
	"flag"
	"io"
	"log/slog"
	"net"
	"os"
	"runtime/debug"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"telephone.computer/server/logging"
	"telephone.computer/shared/logtest"
)

// child is the first argument after a test binary's flags when the monitor runs it as the server: the test runs as
// the server, then, after the server is serving, its case's end. The case's name, the data directory and the replica
// follow.
const child = "monitor.child"

// ends are how a server the monitor runs ends once it is serving, by case: each runs in the server.
var ends = map[string]func(){
	"a panic whose value is content":                      func() { go panics() },
	"a panic whose value forges a traceback, past a pipe": func() { go forges() },
	"SIGQUIT, as the drill sends it":                      func() { _ = syscall.Kill(os.Getpid(), syscall.SIGQUIT) },
	"a stop signal the monitor passes on":                 func() {},
}

// panics panics with the content as its value.
func panics() { panic(errors.New(logtest.Sentinel)) }

// forges panics with a value that forges goroutine headers over frames of content, larger than any pipe holds: the
// monitor keeps only the end of a crash's output, and the runtime drops what the pipe has no room for.
func forges() {
	forged := "\ngoroutine 1 [running]:\nmain." + logtest.Sentinel + "()\n\t" + logtest.Sentinel + ".go:1 +0x1"
	panic(strings.Repeat(forged, 4*crashBytes/len(forged)))
}

// runServer runs the test named test in this binary as the server, under the monitor's watch as Fly's process runs it,
// over the data directory dir and the replica in replica, with its standard error copied to serverLog, and returns
// what watch returned. The server ends as end says, or is killed after a minute.
func runServer(ctx context.Context, test, end, dir, replica string, serverLog io.Writer, logger *slog.Logger) (int,
	error,
) {
	stderr, written, err := os.Pipe()
	if err != nil {
		return 0, err
	}
	var copying sync.WaitGroup
	copying.Go(func() { _, _ = io.Copy(serverLog, stderr) })
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	code, err := watch(ctx, []string{"-test.run=^" + test + "$", "--", child, end, dir, replica}, written, logger)
	err = errors.Join(err, written.Close()) // the copy ends once the server's copy has gone with it
	copying.Wait()
	return code, errors.Join(err, stderr.Close())
}

// asServer runs as the server when this binary is the monitor's child, and then ends as its case says; the process
// ends there.
func asServer() {
	args := flag.Args()
	if len(args) != 4 || args[0] != child {
		return
	}
	env := environment(args[2], args[3], nil)
	os.Exit(start([]string{serving}, func(k string) string { return env[k] }, func(net.Addr) { ends[args[1]]() }))
}

// A real crash of the server: it boots as Fly's process boots it, under the monitor, and crashes once it serves. The
// monitor logs one crashed line, the one report Sentry gets (logging.Crash), of the crash's frames under a constant
// type, and ends as the server did, with 2. Neither its log nor the server's holds the content the crash printed. The
// frames of a crash whose output outgrew the pipe may be cut short, never forged.
func TestACrashIsReportedAsItsFramesAlone(t *testing.T) {
	t.Parallel()
	asServer()
	crashed := `"level":"ERROR","msg":"` + logging.Crashed + `","panic":"` + logging.CrashType + `","frames":`
	for name, want := range map[string][]string{ // what the monitor's log holds
		"a panic whose value is content": {
			crashed + `["telephone.computer/server/cmd/server.panics `, `/server/cmd/server/monitor_test.go:`,
		},
		"a panic whose value forges a traceback, past a pipe": {crashed},
		"SIGQUIT, as the drill sends it":                      {crashed + `["`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log, serverLog := logtest.New(t), logtest.New(t)
			code, err := runServer(t.Context(), "TestACrashIsReportedAsItsFramesAlone", name, t.TempDir(), t.TempDir(),
				serverLog, logging.New(log))
			if err != nil || code != 2 {
				t.Fatalf("the monitor ended with %d, %v; want the crash's 2. The server's log:\n%s", code, err, serverLog)
			}
			// watch has returned, so both logs are whole: what they lack now, they lack.
			for _, line := range want {
				if !strings.Contains(log.String(), line) {
					t.Fatalf("the monitor's log does not hold %s:\n%s", line, log)
				}
			}
			if n := strings.Count(log.String(), `"msg":"`+logging.Crashed+`"`); n != 1 {
				t.Errorf("the monitor logged %d crashes, want 1:\n%s", n, log)
			}
			logtest.Clean(t, log, want[0], want[1:]...)
			logtest.Clean(t, serverLog, `"msg":"serving"`)
		})
	}
}

// Fly signals its own process alone, which is the monitor: it passes a stop signal on, and the server drains and ends
// with 0, as the monitor then does, with no crash to log. The test signals its own process, so it runs alone.
func TestAStopSignalReachesTheServer(t *testing.T) {
	asServer()
	log, serverLog := logtest.New(t), logtest.New(t)
	go func() {
		select {
		case <-serverLog.Seen(`"msg":"serving"`):
			_ = syscall.Kill(os.Getpid(), syscall.SIGTERM)
		case <-t.Context().Done():
		}
	}()
	code, err := runServer(t.Context(), t.Name(), "a stop signal the monitor passes on", t.TempDir(), t.TempDir(),
		serverLog, logging.New(log))
	if err != nil || code != 0 {
		t.Fatalf("the monitor ended with %d, %v; want the server's 0. The server's log:\n%s", code, err, serverLog)
	}
	logtest.Clean(t, serverLog, `"msg":"serving"`)
	if strings.Contains(log.String(), logging.Crashed) {
		t.Errorf("the monitor logged a crash after a stop:\n%s", log)
	}
}

// The crash pipe never holds up a crash: once keepCrashes has handed it to the runtime, which makes it blocking, a
// write it has no room for fails at once, so a crash ends even when its output outgrows what the monitor has read.
func TestTheCrashPipeNeverBlocksACrash(t *testing.T) {
	t.Parallel()
	read, write, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	pipe, err := unix.Dup(int(write.Fd())) // its write end, whose flags the runtime's copy shares
	if err != nil {
		t.Fatal(err)
	}
	err = keepCrashes(write)
	t.Cleanup(func() {
		if err := errors.Join(debug.SetCrashOutput(nil, debug.CrashOptions{}), unix.Close(pipe), read.Close()); err != nil {
			t.Error(err)
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	if flags, err := unix.FcntlInt(uintptr(pipe), unix.F_GETFL, 0); err != nil || flags&unix.O_NONBLOCK == 0 {
		t.Errorf("the crash pipe's flags are %#x, %v; want O_NONBLOCK", flags, err)
	}
}
