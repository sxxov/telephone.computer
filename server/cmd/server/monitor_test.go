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
	"slices"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"telephone.computer/server/config"
	"telephone.computer/server/logging"
	"telephone.computer/server/sentry"
	"telephone.computer/server/sentry/sentrytest"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
)

// child is the first argument after a test binary's flags when the monitor runs it as the server: the test runs as
// the server, then, after the server is serving, its case's end. The case's name, the data directory and the replica
// follow.
const child = "monitor.child"

// ends are how a server the monitor runs ends once it is serving, by case: each runs in the server.
var ends = map[string]func(){
	"a panic whose value is content":                       func() { go panics() },
	"a panic whose value forges tracebacks, past the pipe": func() { go forges() },
	"SIGQUIT, as the drill sends it":                       func() { _ = syscall.Kill(os.Getpid(), syscall.SIGQUIT) },
	"a stop signal the monitor passes on":                  func() {},
}

// panics panics with the content as its value.
func panics() { panic(errors.New(logtest.Sentinel)) }

// forges panics with a value that forges goroutine headers over frames of content, larger than any pipe holds: the
// runtime waits for the monitor to read it, and the monitor keeps only the end of a crash's output.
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

// project is the Sentry project the monitor reports to in the tests; nothing leaves the process.
var project = config.Reports{
	Endpoint: "https://o0.ingest.us.sentry.io/api/1/envelope/", Key: "0123456789abcdef", Environment: "test",
}

// machinePaths are what no event holds besides the content: a file as the machine that built the test keeps it,
// where a frame's file is its import path (traceback.Frames).
var machinePaths = []string{`"filename":"/`}

// A real crash of the server: it boots as Fly's process boots it, under the monitor, and crashes once it serves. The
// monitor logs one crashed line of the crash's frames under a constant type (logging.Crash), which sentry.New sends to
// Sentry as the one event, and ends as the server did, with 2. Neither the monitor's log, nor the server's, nor the
// event holds the content the crash printed. A crash whose output outgrows the pipe waits for the monitor, which keeps
// the end: the real frames, never those its value forges.
func TestACrashIsReportedAsItsFramesAlone(t *testing.T) {
	t.Parallel()
	asServer()
	crashed := `"level":"ERROR","msg":"` + logging.Crashed + `","panic":"` + logging.CrashType + `","frames":`
	event := []string{
		`"logentry":{"formatted":"` + logging.Crashed + `"}`, `"exception":{"values":[{"type":"` + logging.CrashType + `"`,
	}
	for name, tc := range map[string]struct {
		log, event []string // what the monitor's log holds, and what the event holds besides event
	}{
		"a panic whose value is content": {
			log: []string{crashed + `["telephone.computer/server/cmd/server.panics `, `/server/cmd/server/monitor_test.go:`},
			event: []string{`{"function":"telephone.computer/server/cmd/server.panics",` +
				`"filename":"telephone.computer/server/cmd/server/monitor_test.go","lineno":`},
		},
		"a panic whose value forges tracebacks, past the pipe": {
			log: []string{crashed + `["telephone.computer/server/cmd/server.forges `},
		},
		"SIGQUIT, as the drill sends it": {
			log: []string{crashed + `["`}, event: []string{`"stacktrace":{"frames":[{"function":"`},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log, serverLog := logtest.New(t), logtest.New(t)
			sent := sentrytest.Sent(project, machinePaths, sentrytest.Taken, slices.Concat(event, tc.event)...)
			reports := sentry.New(project, httpstub.New(t, sent), logging.New(log))
			code, err := runServer(t.Context(), "TestACrashIsReportedAsItsFramesAlone", name, t.TempDir(), t.TempDir(),
				serverLog, logging.NewReporting(log, reports))
			if err != nil || code != 2 {
				t.Fatalf("the monitor ended with %d, %v; want the crash's 2. The server's log:\n%s", code, err, serverLog)
			}
			if err := reports.Close(t.Context()); err != nil {
				t.Fatal(err)
			}
			// watch has returned, so both logs are whole: what they lack now, they lack.
			for _, line := range tc.log {
				if !strings.Contains(log.String(), line) {
					t.Fatalf("the monitor's log does not hold %s:\n%s", line, log)
				}
			}
			if n := strings.Count(log.String(), `"msg":"`+logging.Crashed+`"`); n != 1 {
				t.Errorf("the monitor logged %d crashes, want 1:\n%s", n, log)
			}
			logtest.Clean(t, log, tc.log[0], tc.log[1:]...)
			logtest.Clean(t, serverLog, `"msg":"serving"`)
		})
	}
}

// Fly signals its own process alone, which is the monitor: it passes a stop signal on, and the server drains and ends
// with 0, as the monitor then does, with no crash to log or send. The monitor starts the server from its own binary,
// whatever name it was started under, here one no file has. The test signals its own process and renames it, so it
// runs alone.
func TestAStopSignalReachesTheServer(t *testing.T) {
	asServer()
	name := os.Args[0]
	os.Args[0] = "telephone-computer-no-such-binary"
	t.Cleanup(func() { os.Args[0] = name })
	log, serverLog := logtest.New(t), logtest.New(t)
	reports := sentry.New(project, httpstub.New(t), logging.New(log)) // which fails the test if anything is sent
	go func() {
		select {
		case <-serverLog.Seen(`"msg":"serving"`):
			_ = syscall.Kill(os.Getpid(), syscall.SIGTERM)
		case <-t.Context().Done():
		}
	}()
	code, err := runServer(t.Context(), t.Name(), "a stop signal the monitor passes on", t.TempDir(), t.TempDir(),
		serverLog, logging.NewReporting(log, reports))
	if err != nil || code != 0 {
		t.Fatalf("the monitor ended with %d, %v; want the server's 0. The server's log:\n%s", code, err, serverLog)
	}
	if err := reports.Close(t.Context()); err != nil {
		t.Fatal(err)
	}
	logtest.Clean(t, serverLog, `"msg":"serving"`)
	if strings.Contains(log.String(), logging.Crashed) {
		t.Errorf("the monitor logged a crash after a stop:\n%s", log)
	}
}

// The crash pipe loses no write of a crash: once keepCrashes has handed it to the runtime it stays blocking, so a write
// the pipe has no room for waits for the monitor, which reads the pipe to its end and does nothing else. Were the
// monitor gone, the write would fail at once, the pipe having no reader.
func TestTheCrashPipeBlocks(t *testing.T) {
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
	if flags, err := unix.FcntlInt(uintptr(pipe), unix.F_GETFL, 0); err != nil || flags&unix.O_NONBLOCK != 0 {
		t.Errorf("the crash pipe's flags are %#x, %v; want no O_NONBLOCK", flags, err)
	}
}
