package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net"
	"os"
	"runtime"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"telephone.computer/server/harness/collector"
	"telephone.computer/server/harness/host"
	"telephone.computer/server/sentry"
	"telephone.computer/shared/harness/killer"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
)

// ends are how a server the monitor runs ends once it is serving, by case: each runs in the server.
var ends = map[string]func(){
	"a panic whose value is content":                       func() { go crashWithContent() },
	"a panic whose value forges tracebacks, past the pipe": func() { go forgeHeaders() },
	"SIGQUIT, as the drill sends it":                       holdWhileQuitting,
	"a stop signal the monitor passes on":                  func() {},
}

// crashWithContent panics with the content as its value.
func crashWithContent() { panic(errors.New(sink.Sentinel)) }

// word is a machine word made of the content, which the runtime prints in hex as an argument of a goroutine holding it.
var word = binary.LittleEndian.Uint64([]byte(sink.Sentinel))

// holdWhileQuitting has a goroutine hold word while the server quits on SIGQUIT, as the drill sends it: the runtime
// prints every goroutine, the parked one's argument too.
func holdWhileQuitting() {
	parked := make(chan struct{})
	go holdWord(word, parked)
	<-parked
	_ = syscall.Kill(os.Getpid(), syscall.SIGQUIT)
}

// holdWord holds word as its argument, live until the process ends, once it has said it has parked: it waits on a
// channel no one closes.
//
//go:noinline
func holdWord(word uint64, parked chan<- struct{}) {
	never := make(chan struct{})
	close(parked)
	<-never
	runtime.KeepAlive(word)
}

// forgeHeaders panics with a value that forges goroutine headers over frames of content, larger than any pipe holds:
// the runtime waits for the monitor to read it, and the monitor keeps only the end of a crash's output.
func forgeHeaders() {
	forged := "\ngoroutine 1 [running]:\nmain." + sink.Sentinel + "()\n\t" + sink.Sentinel + ".go:1 +0x1"
	panic(strings.Repeat(forged, 4*crashBytes/len(forged)))
}

// runServer runs the test named test in this binary as the server, under the monitor's watch as Fly's process runs it,
// over the data directory dir and the replica in replica, with its standard error copied to serverLog, and returns
// what watch returned. The server ends as end, a case of ends, says, or is killed after a minute. The test runs as the
// monitor's child again (killer.BuildChildArgs), and runAsServer, at its start, serves.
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
	code, err := monitorServer(ctx, killer.BuildChildArgs(test, end, dir, replica), written, logger)
	err = errors.Join(err, written.Close()) // the copy ends once the server's copy has gone with it
	copying.Wait()
	return code, errors.Join(err, stderr.Close())
}

// runAsServer runs as the server when this process is the child runServer started for the test named test, and then
// ends as its case says, once it serves; the process ends there.
func runAsServer(test string) {
	args, ok := killer.ParseChild(test)
	if !ok || len(args) != 3 {
		return
	}
	env := host.BuildEnvironment(args[1], args[2], nil)
	os.Exit(start([]string{serving}, func(k string) string { return env[k] }, func(net.Addr) { ends[args[0]]() }))
}

// leaks are what no event holds besides the content: a file as the machine that built the test keeps it, where a
// frame's file is its import path (traceback.ParseFrames), and a machine word, as the runtime prints an argument, a pc
// offset or a register.
var leaks = []string{`"filename":"/`, "0x"}

// crashKeys are the keys a crash's event has, then those of its one exception, then those of each of its frames: no
// transaction, tag or extra, and nothing beside the frames.
var crashKeys = [3][]string{
	{"environment", "event_id", "exception", "fingerprint", "level", "logentry", "logger", "platform", "timestamp"},
	{"stacktrace", "type", "value"},
	{"filename", "function", "in_app", "lineno"},
}

// judgeFrames judges a crash's event, decoded: it and its one exception and each frame have crashKeys, and the
// exception's value is logging.Crashed, never the panic's.
func judgeFrames(event string) error {
	var keyed map[string]json.RawMessage
	var crash struct {
		Exception struct{ Values []map[string]json.RawMessage }
	}
	if err := errors.Join(json.Unmarshal([]byte(event), &keyed), json.Unmarshal([]byte(event), &crash)); err != nil {
		return err
	}
	if n := len(crash.Exception.Values); n != 1 {
		return fmt.Errorf("the event has %d exceptions, want 1", n)
	}
	exception := crash.Exception.Values[0]
	var value string
	var stack struct{ Frames []map[string]json.RawMessage }
	err := errors.Join(json.Unmarshal(exception["value"], &value), json.Unmarshal(exception["stacktrace"], &stack),
		checkKeys("the event", keyed, crashKeys[0]), checkKeys("its exception", exception, crashKeys[1]))
	for _, frame := range stack.Frames {
		err = errors.Join(err, checkKeys("a frame", frame, crashKeys[2]))
	}
	if value != logging.Crashed {
		err = errors.Join(err, fmt.Errorf("the exception's value is %q, want %q", value, logging.Crashed))
	}
	return err
}

// checkKeys fails unless decoded, what names, has the keys want, in order.
func checkKeys(what string, decoded map[string]json.RawMessage, want []string) error {
	if got := slices.Sorted(maps.Keys(decoded)); !slices.Equal(got, want) {
		return fmt.Errorf("%s has the keys %q, want %q", what, got, want)
	}
	return nil
}

// A real crash of the server: it boots as Fly's process boots it, under the monitor, and crashes once it serves. The
// monitor logs one crashed line of the crash's frames under a constant type (logging.Crash), which sentry.New sends to
// Sentry as the one event, and ends as the server did, with 2. Neither the monitor's log, nor the server's, nor the
// event holds the content the crash printed, or any word the runtime printed, and the event holds nothing beside the
// frames. A crash whose output outgrows the pipe waits for the monitor, which keeps the end: the real frames, never
// those its value forges.
func TestACrashIsReportedAsItsFramesAlone(t *testing.T) {
	t.Parallel()
	test := t.Name() // the test each case's server runs as, not the case's
	runAsServer(test)
	crashed := sink.FormatLine(slog.LevelError, logging.Crashed) + `,"panic":"` + logging.CrashType + `","frames":`
	event := []string{
		`"logentry":{"formatted":"` + logging.Crashed + `"}`, `"exception":{"values":[{"type":"` + logging.CrashType + `"`,
	}
	for name, tc := range map[string]struct {
		log, event []string // what the monitor's log holds, and what the event holds besides event
	}{
		"a panic whose value is content": {
			log: []string{crashed + `["telephone.computer/server/cmd/server.crashWithContent `, `/server/cmd/server/monitor_test.go:`},
			event: []string{`{"function":"telephone.computer/server/cmd/server.crashWithContent",` +
				`"filename":"telephone.computer/server/cmd/server/monitor_test.go","lineno":`},
		},
		"a panic whose value forges tracebacks, past the pipe": {
			log: []string{crashed + `["telephone.computer/server/cmd/server.forgeHeaders `},
		},
		"SIGQUIT, as the drill sends it": {
			log: []string{crashed + `["`}, event: []string{`"stacktrace":{"frames":[{"function":"`},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log, serverLog := sink.New(t), sink.New(t)
			sent := collector.ExpectJudged(collector.Project, leaks, collector.Taken, judgeFrames,
				slices.Concat(event, tc.event)...)
			reports, err := sentry.New(collector.Project, stub.New(t, sent), logging.New(log))
			if err != nil {
				t.Fatal(err)
			}
			code, err := runServer(t.Context(), test, name, t.TempDir(), t.TempDir(), serverLog,
				logging.MakeReporting(log, reports))
			if err != nil || code != 2 {
				t.Fatalf("the monitor ended with %d, %v; want the crash's 2. The server's log:\n%s", code, err, serverLog)
			}
			if err := reports.Close(t.Context()); err != nil {
				t.Fatal(err)
			}
			// monitorServer has returned, so both logs are whole: what they lack now, they lack.
			for _, line := range tc.log {
				if !strings.Contains(log.String(), line) {
					t.Fatalf("the monitor's log does not hold %s:\n%s", line, log)
				}
			}
			if n := strings.Count(log.String(), `"msg":"`+logging.Crashed+`"`); n != 1 {
				t.Errorf("the monitor logged %d crashes, want 1:\n%s", n, log)
			}
			if strings.Contains(log.String(), "0x") {
				t.Errorf("the monitor logged a word the runtime printed:\n%s", log)
			}
			sink.Clean(t, log, tc.log[0], tc.log[1:]...)
			sink.Clean(t, serverLog, `"msg":"serving"`)
		})
	}
}

// Fly signals its own process alone, which is the monitor: it passes a stop signal on, and the server drains and ends
// with 0, as the monitor then does, with no crash to log or send. The monitor starts the server from its own binary,
// whatever name it was started under, here one no file has. The test signals its own process and renames it, so it
// runs alone.
func TestAStopSignalReachesTheServer(t *testing.T) {
	runAsServer(t.Name())
	name := os.Args[0]
	os.Args[0] = "telephone-computer-no-such-binary"
	t.Cleanup(func() { os.Args[0] = name })
	log, serverLog := sink.New(t), sink.New(t)
	// stub.New(t) with no exchange fails the test if anything is sent
	reports, err := sentry.New(collector.Project, stub.New(t), logging.New(log))
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		select {
		case <-serverLog.Watch(`"msg":"serving"`):
			_ = syscall.Kill(os.Getpid(), syscall.SIGTERM)
		case <-t.Context().Done():
		}
	}()
	code, err := runServer(t.Context(), t.Name(), "a stop signal the monitor passes on", t.TempDir(), t.TempDir(),
		serverLog, logging.MakeReporting(log, reports))
	if err != nil || code != 0 {
		t.Fatalf("the monitor ended with %d, %v; want the server's 0. The server's log:\n%s", code, err, serverLog)
	}
	if err := reports.Close(t.Context()); err != nil {
		t.Fatal(err)
	}
	sink.Clean(t, serverLog, `"msg":"serving"`)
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
