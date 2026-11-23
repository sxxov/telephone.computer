package core

import (
	"io"
	"log"
	"log/slog"
	"strings"
	"sync"
	"testing"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/network"
	"telephone.computer/shared/harness/sink"
)

type loggingNetwork struct{ *network.Connector }

func (n loggingNetwork) Init(br *bridgev2.Bridge) {
	slog.Warn(sink.Sentinel)
	br.Log.Warn().Str("body", sink.Sentinel).Msg(sink.Sentinel)
	n.Connector.Init(br)
}

// New installs process-wide defaults, so this test runs alone and restores them before other tests run.
func TestCoreStartupDropsContentFromBridgeAndDefaultLogs(t *testing.T) {
	previous, output, flags := slog.Default(), log.Writer(), log.Flags()
	slog.SetDefault(slog.New(slog.DiscardHandler))
	defaultLog = sync.Once{}
	out := sink.New(t)
	logOutput = out
	t.Cleanup(func() {
		slog.SetDefault(previous)
		log.SetOutput(output)
		log.SetFlags(flags)
		defaultLog = sync.Once{}
		logOutput = io.Discard
	})
	c := New(nil, nil, &Network{Connector: loggingNetwork{&network.Connector{ID: "testnet"}}})
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
	log.Print(sink.Sentinel)
	slog.Info(sink.Sentinel)

	const defaultMessage = "other code logged; its text is dropped"
	for _, want := range []struct {
		line  string
		count int
	}{
		{sink.FormatLine(slog.LevelWarn, defaultMessage) + "}", 1}, // connector initialization
		{sink.FormatLine(slog.LevelWarn, bridge.UpstreamLogMessage) + "}", 1},
		{sink.FormatLine(slog.LevelInfo, defaultMessage) + "}", 2},
	} {
		if count := strings.Count(out.String(), want.line); count != want.count {
			t.Fatalf("found %d occurrences of %s, want %d", count, want.line, want.count)
		}
		sink.Clean(t, out, want.line)
	}
}
