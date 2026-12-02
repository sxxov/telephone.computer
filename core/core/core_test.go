package core

import (
	"context"
	"errors"
	"io"
	"log"
	"log/slog"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/harness/network"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
)

// The chat list and a chat's bar come from the store Start opened, and name a chat's network as the connector the
// core runs for it names itself; a chat of a network the core runs no connector for has no name.
func TestTheInboxAndTheBarNameEachChatsNetworkByTheConnectorTheCoreRuns(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		c, br, err := startCore(templates.Empty.Open(t), nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer br.Stop()
		request := &corev1.ObserveInboxRequest{Filter: corev1.InboxFilter_INBOX_FILTER_ALL}
		if err := c.ObserveInbox(t.Context(), request, nil); !errors.Is(err, ErrNotStarted) {
			t.Fatalf("ObserveInbox before Start: %v, want ErrNotStarted", err)
		}
		if err := c.ObserveChat(t.Context(), &corev1.ObserveChatRequest{}, nil); !errors.Is(err, ErrNotStarted) {
			t.Fatalf("ObserveChat before Start: %v, want ErrNotStarted", err)
		}
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		running := br.Network.GetName()
		if err := c.store.Load().Write(t.Context(), func(q *coredb.Queries) error {
			for _, network := range []string{running.NetworkID, "othernet"} {
				account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: network, LoginID: "login"})
				if err != nil {
					return err
				}
				if _, err := q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: canon.FormatChatKey(network, "login", "c"),
					AccountID: account, Title: network, Capabilities: "{}"}); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithCancel(t.Context())
		names := map[string]string{}
		err = c.ObserveInbox(ctx, request, func(response *corev1.ObserveInboxResponse) error {
			for _, row := range response.GetRows() {
				names[row.Title] = row.NetworkName
			}
			cancel()
			return nil
		})
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("ObserveInbox ended with %v, want context.Canceled", err)
		}
		want := map[string]string{running.NetworkID: running.DisplayName, "othernet": ""}
		if len(names) != len(want) || names[running.NetworkID] != want[running.NetworkID] || names["othernet"] != "" {
			t.Errorf("network names by chat %v, want %v", names, want)
		}
		for network, name := range want {
			ctx, cancel := context.WithCancel(t.Context())
			var rows []*corev1.ChatRow
			request := &corev1.ObserveChatRequest{ChatKey: canon.FormatChatKey(network, "login", "c")}
			err := c.ObserveChat(ctx, request, func(response *corev1.ObserveChatResponse) error {
				rows = response.GetRows()
				cancel()
				return nil
			})
			if !errors.Is(err, context.Canceled) || len(rows) != 1 || rows[0].NetworkName != name {
				t.Errorf("ObserveChat of %s's chat: %v (%v), want one row named %q", network, rows, err, name)
			}
		}
		if err := c.Close(); err != nil {
			t.Error(err)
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

// The timeline comes from the core.sqlite that Start opened, and only after Start; a second Start fails.
func TestAStartedCoreObservesItsStoreAndStartsOnce(t *testing.T) {
	t.Parallel()
	c := New(app.Host{}.Serve(), nil, nil)
	request := &corev1.ObserveTimelineRequest{ChatKey: "c", Limit: 50}
	if err := c.ObserveTimeline(t.Context(), request, nil); !errors.Is(err, ErrNotStarted) {
		t.Fatalf("ObserveTimeline before Start: %v, want ErrNotStarted", err)
	}
	dir := t.TempDir()
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := c.store.Load().Close(); err != nil {
			t.Error(err)
		}
	})
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err == nil {
		t.Error("a second Start succeeded")
	}

	ctx, cancel := context.WithCancel(t.Context())
	var first *corev1.ObserveTimelineResponse
	err := c.ObserveTimeline(ctx, request, func(response *corev1.ObserveTimelineResponse) error {
		first = response
		cancel()
		return nil
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("ObserveTimeline ended with %v, want context.Canceled", err)
	}
	if !first.GetSnapshot() || len(first.GetRows()) != 0 {
		t.Errorf("first update %v; want the empty snapshot of a chat the store lacks", first)
	}
}

// The timeline ends a run's day at midnight in the zone the host names, not in UTC: two of one sender's messages a
// minute apart, either side of midnight in Kuala Lumpur, stand alone. A host that names no zone still opens the
// timeline, in UTC, where the two are one run.
func TestObserveTimelineEndsARunsDayInTheHostsZone(t *testing.T) {
	t.Parallel()
	alone, first, last := corev1.RunPosition_RUN_POSITION_ALONE, corev1.RunPosition_RUN_POSITION_FIRST,
		corev1.RunPosition_RUN_POSITION_LAST
	midnight := time.Date(2026, 11, 9, 0, 0, 0, 0, time.FixedZone("MYT", 8*60*60))
	for name, tc := range map[string]struct {
		host app.Host
		want []corev1.RunPosition
	}{
		"in Kuala Lumpur":     {host: app.Host{Zone: "Asia/Kuala_Lumpur"}, want: []corev1.RunPosition{alone, alone}},
		"naming no zone, UTC": {host: app.Host{NoZone: true}, want: []corev1.RunPosition{first, last}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := New(tc.host.Serve(), nil, nil)
			if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
				t.Fatal(err)
			}
			s := c.store.Load()
			t.Cleanup(func() {
				if err := s.Close(); err != nil {
					t.Error(err)
				}
			})
			if err := s.Write(t.Context(), backend.SeedHistory("bob", midnight.Add(-time.Minute), midnight)); err != nil {
				t.Fatal(err)
			}

			ctx, cancel := context.WithCancel(t.Context())
			var runs []corev1.RunPosition
			err := c.ObserveTimeline(ctx, &corev1.ObserveTimelineRequest{ChatKey: backend.ChatKey, Limit: 50},
				func(response *corev1.ObserveTimelineResponse) error {
					for _, row := range response.GetRows() {
						runs = append(runs, row.GetRun())
					}
					cancel()
					return nil
				})
			if !errors.Is(err, context.Canceled) || !slices.Equal(runs, tc.want) {
				t.Errorf("ObserveTimeline ended with %v after the runs %v; want context.Canceled after %v", err, runs,
					tc.want)
			}
		})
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
