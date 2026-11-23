package libsignal

import (
	"bytes"
	"errors"
	"log/slog"
	"os"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

	signal "go.mau.fi/libsignal/logger"
	"go.mau.fi/libsignal/serialize"

	"telephone.computer/core/bridge"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// libsignal prints every line it logs to stdout until its logger is set up. Through Setup, a line keeps its level
// alone, one below the core's least level is dropped, and none reaches stdout: neither the lines logged through its
// package's functions, as all of libsignal's code logs, nor the one its serializer logs for a message it cannot read.
// The test takes the process's stdout, a pipe it reads, and libsignal's logger, so it runs alone, and puts both back
// before it ends.
func TestLibsignalsLinesKeepTheirLevelAloneAndReachNoStdout(t *testing.T) {
	before, stdout := signal.Logger, os.Stdout
	read, printing, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	restore := sync.OnceValue(func() error {
		signal.Logger, os.Stdout = before, stdout
		return printing.Close()
	})
	t.Cleanup(func() {
		if err := restore(); err != nil {
			t.Error(err)
		}
	})
	var printed bytes.Buffer
	var reading sync.WaitGroup
	var readErr error
	reading.Go(func() { _, readErr = printed.ReadFrom(read) })
	os.Stdout = printing
	synctest.Test(t, func(t *testing.T) {
		out := sink.New(t)
		RouteLogger(bridge.WrapLog(logging.New(out)))
		signal.Debug("Returning keypair: ", sink.Sentinel)
		signal.Info("Decrypted message: ", sink.Sentinel)
		signal.Warning(errors.New(sink.Sentinel))
		signal.Error("Unable to decrypt message: ", sink.Sentinel)
		if _, err := serialize.NewProtoBufSerializer().SignalMessage.Deserialize(nil); err == nil {
			t.Fatal("libsignal read a signal message of no bytes")
		}
		sink.Clean(t, out, sink.FormatLine(slog.LevelInfo, bridge.UpstreamLogMessage)+"}",
			sink.FormatLine(slog.LevelWarn, bridge.UpstreamLogMessage)+"}",
			sink.FormatLine(slog.LevelError, bridge.UpstreamLogMessage)+"}")
		if lines := strings.Count(out.String(), "\n"); lines != 4 {
			t.Errorf("%d lines; want one each for Info, Warning and both Errors, and none for Debug:\n%s", lines,
				out.String())
		}
	})
	err = restore() // the pipe has no writer left, so the read ends
	reading.Wait()
	if err := errors.Join(err, readErr, read.Close()); err != nil {
		t.Fatal(err)
	}
	if printed.Len() != 0 {
		t.Errorf("stdout got %q; want nothing", printed.String())
	}
}
