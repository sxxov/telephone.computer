package core

import (
	"errors"
	"io"
	"log"
	"log/slog"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/network"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
)

// Each network the core runs is named as its connector names itself (bridgev2's BridgeName), and none is named while
// the core runs no bridge.
func TestTheCoreNamesEachNetworkByItsConnector(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		if names := New(nil, nil, nil).listNetworkNames(); names != nil {
			t.Errorf("a core with no bridge names %v; want none", names)
		}
		c, br, err := startCore(templates.Empty.Open(t), nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer br.Stop()
		running := br.Network.GetName()
		if names := c.listNetworkNames(); len(names) != 1 || names[running.NetworkID] != running.DisplayName {
			t.Errorf("the core names %v; want %s named %q", names, running.NetworkID, running.DisplayName)
		}
	})
}

// Start opens core.sqlite in a data directory that exists, whether or not it names our server, and fails, opening
// nothing, when the directory does not exist.
func TestStartFailsWhenTheDataDirectoryDoesNotExist(t *testing.T) {
	t.Parallel()
	existing := func(t *testing.T) string { return t.TempDir() }
	for name, tc := range map[string]struct {
		dir     func(t *testing.T) string
		server  string
		started bool
	}{
		"an existing directory": {dir: existing, started: true},
		"a missing directory":   {dir: func(t *testing.T) string { return filepath.Join(t.TempDir(), "missing") }},
		"our server":            {dir: existing, server: "https://api.telephone.test", started: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			// A strict stub with no answers: Start calls nothing on our server.
			c := New(nil, stub.New(t).Transport, nil)
			_, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: tc.dir(t), ServerUrl: tc.server})
			if s := c.store.Load(); s != nil {
				t.Cleanup(func() {
					if err := s.Close(); err != nil {
						t.Error(err)
					}
				})
			}
			if started := err == nil; started != tc.started {
				t.Errorf("Start's error %v; want started %t", err, tc.started)
			}
			if opened := c.store.Load() != nil; opened != tc.started {
				t.Errorf("Start opened core.sqlite: %t; want %t", opened, tc.started)
			}
		})
	}
}

// Start opens core.sqlite, which the other services read only after it; a second Start fails.
func TestStartOpensTheStoreOnce(t *testing.T) {
	t.Parallel()
	c := New(nil, nil, nil)
	if _, err := c.loadStore(); !errors.Is(err, ErrNotStarted) {
		t.Fatalf("the store before Start: %v, want ErrNotStarted", err)
	}
	dir := t.TempDir()
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
		t.Fatal(err)
	}
	s, err := c.loadStore()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err == nil {
		t.Error("a second Start succeeded")
	}
}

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
	c := New(nil, nil, &bridge.Network{Connector: loggingNetwork{&network.Connector{ID: "testnet"}}})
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
