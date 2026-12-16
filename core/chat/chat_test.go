package chat

import (
	"context"
	"errors"
	"io"
	"path/filepath"
	"slices"
	"testing"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/logging"
)

// errNotStarted stands in for the lifecycle's ErrNotStarted, which each read returns before Start.
var errNotStarted = errors.New("not started")

// openService returns the chat service over a core.sqlite of its own, which host names the zone of, with no Matrix
// side, naming the networks names names.
func openService(t *testing.T, host app.Host, names map[string]string) (*Service, *store.Store) {
	s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	return New(host.Serve(), func() (*store.Store, error) { return s, nil },
		func() (*bridge.Connector, error) { return nil, errNotStarted }, func() (*coresync.Sync, error) { return nil, coresync.ErrNoServer },
		func() map[string]string { return names }, logging.New(io.Discard)), s
}

// Before Start, each method fails as the read it needs does; with no Matrix side, SetHistorySync fails as the Matrix
// side's read does; and once the store's read returns it, the timeline opens with an empty snapshot of a chat the store
// lacks.
func TestEachMethodFailsAsItsReadDoesBeforeStart(t *testing.T) {
	t.Parallel()
	unstarted := New(app.Host{}.Serve(), func() (*store.Store, error) { return nil, errNotStarted },
		func() (*bridge.Connector, error) { return nil, errNotStarted }, func() (*coresync.Sync, error) { return nil, coresync.ErrNoServer },
		func() map[string]string { return nil },
		logging.New(io.Discard))
	timeline := &corev1.ObserveTimelineRequest{ChatKey: "c", Limit: 50}
	if err := unstarted.ObserveTimeline(t.Context(), timeline, nil); !errors.Is(err, errNotStarted) {
		t.Errorf("ObserveTimeline before Start: %v, want the store's read's error", err)
	}
	if err := unstarted.ObserveChat(t.Context(), &corev1.ObserveChatRequest{}, nil); !errors.Is(err, errNotStarted) {
		t.Errorf("ObserveChat before Start: %v, want the store's read's error", err)
	}
	if err := unstarted.ObserveDraft(t.Context(), &corev1.ObserveDraftRequest{}, nil); !errors.Is(err, errNotStarted) {
		t.Errorf("ObserveDraft before Start: %v, want the store's read's error", err)
	}
	if _, err := unstarted.SetDraft(t.Context(), &corev1.SetDraftRequest{}); !errors.Is(err, errNotStarted) {
		t.Errorf("SetDraft before Start: %v, want the store's read's error", err)
	}
	c, _ := openService(t, app.Host{}, nil)
	full := &corev1.SetHistorySyncRequest{ChatKey: "c", Sync: corev1.HistorySync_HISTORY_SYNC_FULL}
	if _, err := c.SetHistorySync(t.Context(), full); !errors.Is(err, errNotStarted) {
		t.Errorf("SetHistorySync with no Matrix side: %v, want the Matrix side's read's error", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	var first *corev1.ObserveTimelineResponse
	err := c.ObserveTimeline(ctx, timeline, func(response *corev1.ObserveTimelineResponse) error {
		first = response
		cancel()
		return nil
	})
	if !errors.Is(err, context.Canceled) || !first.GetSnapshot() || len(first.GetRows()) != 0 {
		t.Errorf("ObserveTimeline ended with %v after %v; want the empty snapshot of a chat the store lacks", err, first)
	}
}

// A chat's bar names its network as the names the service reads name it; a chat of a network they do not name has no
// network name.
func TestTheBarNamesItsChatsNetworkAsTheNamesRead(t *testing.T) {
	t.Parallel()
	c, s := openService(t, app.Host{}, map[string]string{"testnet": "Test Net"})
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		for _, network := range []string{"testnet", "othernet"} {
			account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: network, LoginID: "account"})
			if err != nil {
				return err
			}
			if _, err := q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: canon.FormatChatKey(network, "account", "c"),
				AccountID: account, Title: network, Capabilities: "{}"}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for network, name := range map[string]string{"testnet": "Test Net", "othernet": ""} {
		ctx, cancel := context.WithCancel(t.Context())
		var rows []*corev1.ChatRow
		request := &corev1.ObserveChatRequest{ChatKey: canon.FormatChatKey(network, "account", "c")}
		err := c.ObserveChat(ctx, request, func(response *corev1.ObserveChatResponse) error {
			rows = response.GetRows()
			cancel()
			return nil
		})
		if !errors.Is(err, context.Canceled) || len(rows) != 1 || rows[0].NetworkName != name {
			t.Errorf("ObserveChat of %s's chat: %v (%v), want one row named %q", network, rows, err, name)
		}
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
			c, s := openService(t, tc.host, nil)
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
