package core

import (
	"log"
	"log/slog"
	"strings"
	"sync"
	"testing"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/bridge/bridgetest"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
)

type loggingNetwork struct{ *bridgetest.Network }

func (n loggingNetwork) Init(br *bridgev2.Bridge) {
	slog.Warn(logtest.Sentinel)
	br.Log.Warn().Str("body", logtest.Sentinel).Msg(logtest.Sentinel)
	n.Network.Init(br)
}

// Start installs process-wide defaults, so this test runs alone and restores them before other tests run.
func TestCoreStartupDropsContentFromBridgeAndDefaultLogs(t *testing.T) {
	previous, output, flags := slog.Default(), log.Writer(), log.Flags()
	slog.SetDefault(slog.New(slog.DiscardHandler))
	defaultLog = sync.Once{}
	t.Cleanup(func() {
		slog.SetDefault(previous)
		log.SetOutput(output)
		log.SetFlags(flags)
		defaultLog = sync.Once{}
	})
	out := logtest.New(t)
	c := New(nil, nil, &Network{Connector: loggingNetwork{&bridgetest.Network{ID: "testnet"}}})
	c.log = logging.New(out)
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
	log.Print(logtest.Sentinel)
	slog.Info(logtest.Sentinel)

	const defaultMessage = "other code logged; its text is dropped"
	for _, want := range []struct {
		line  string
		count int
	}{
		{logtest.Line(slog.LevelWarn, defaultMessage) + "}", 1}, // connector initialization
		{logtest.Line(slog.LevelWarn, bridge.UpstreamMessage) + "}", 1},
		{logtest.Line(slog.LevelInfo, defaultMessage) + "}", 2},
	} {
		if count := strings.Count(out.String(), want.line); count != want.count {
			t.Fatalf("found %d occurrences of %s, want %d", count, want.line, want.count)
		}
		logtest.Clean(t, out, want.line)
	}
}
