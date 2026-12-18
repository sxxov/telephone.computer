package store

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"

	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// The accounts stream lists every account in the order its row was made, each under its key and its network's name,
// with its name and its state as convertState reads its last bridge state. A report updates its row, a write to a
// column it does not show sends nothing, and an account's delete removes its row.
func TestTheAccountsStreamListsEachAccountInTheOrderItWasRecorded(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		ctx := t.Context()
		const elsewhere = "othernet" // a network the core does not run, so it has no name
		var first int64
		if err := s.Write(ctx, func(q *coredb.Queries) (err error) {
			if first, err = q.ReadAccount(ctx, coredb.ReadAccountParams{Network: testNetwork, LoginID: "first"}); err != nil {
				return err
			}
			if _, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: elsewhere, LoginID: "second"}); err != nil {
				return err
			}
			return q.SetAccountState(ctx, coredb.SetAccountStateParams{ID: first, State: string(status.StateConnected),
				Name: "First"})
		}); err != nil {
			t.Fatal(err)
		}
		convertState := func(state status.BridgeStateEvent) corev1.SyncState {
			if state == status.StateConnected {
				return corev1.SyncState_SYNC_STATE_CONNECTED
			}
			return corev1.SyncState_SYNC_STATE_CONNECTING
		}
		updates := observeUpdates(t, func(ctx context.Context, send func(*corev1.ObserveSyncStatusResponse) error) error {
			return s.ObserveAccounts(ctx, testNetworks, convertState, send)
		})
		firstKey, secondKey := canon.FormatAccountKey(testNetwork, "first"), canon.FormatAccountKey(elsewhere, "second")
		snapshot, err := receiveNext(updates)
		want := corev1.NewObserveSyncStatusResponse(true, []*corev1.SyncStatusRow{
			{Key: firstKey, NetworkName: testNetworks[testNetwork], AccountName: "First",
				State: corev1.SyncState_SYNC_STATE_CONNECTED},
			{Key: secondKey, State: corev1.SyncState_SYNC_STATE_CONNECTING},
		}, nil)
		if err != nil || !proto.Equal(snapshot, want) {
			t.Fatalf("the first update is %v (%v); want %v", snapshot, err, want)
		}

		if err := s.Write(ctx, func(q *coredb.Queries) error {
			second, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: elsewhere, LoginID: "second"})
			if err != nil {
				return err
			}
			return q.SetAccountState(ctx, coredb.SetAccountStateParams{ID: second, State: string(status.StateConnected)})
		}); err != nil {
			t.Fatal(err)
		}
		update, err := receiveNext(updates)
		if err != nil || len(update.GetChanges()) != 1 || update.GetChanges()[0].GetUpdate() == nil ||
			update.GetRows()[0].GetKey() != secondKey ||
			update.GetRows()[0].GetState() != corev1.SyncState_SYNC_STATE_CONNECTED {
			t.Fatalf("the second account's report sent %v (%v); want its row updated to connected", update, err)
		}

		if err := s.Write(ctx, func(q *coredb.Queries) error {
			return q.SetAccountPushTokenDigest(ctx, coredb.SetAccountPushTokenDigestParams{PushTokenDigest: "digest",
				ID: first})
		}); err != nil {
			t.Fatal(err)
		}
		if update, err := receiveNext(updates); !errors.Is(err, errNoUpdate) {
			t.Fatalf("a write the list does not show sent %v (%v); want nothing", update, err)
		}

		if err := s.DeleteAccount(ctx, testNetwork, "first"); err != nil {
			t.Fatal(err)
		}
		update, err = receiveNext(updates)
		if err != nil || len(update.GetChanges()) != 1 || update.GetChanges()[0].GetRemove().GetKey() != firstKey {
			t.Errorf("the first account's delete sent %v (%v); want its row removed", update, err)
		}
	})
}
