package linking_test

import (
	"context"
	"slices"
	"sync"
	"testing"
	"testing/synctest"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
)

// The accounts screen lists each linked account from one ObserveSyncStatus stream, in the order the accounts were
// linked: each link inserts its account after the one linked before it, a change in how its connection stands updates
// its row, and Unlink removes it, leaving the other.
func TestTheAccountsListShowsEachLinkInLinkOrderUntilItIsUnlinked(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const other = "15550000002"
		server := phone.New(t)
		network := whatsapp.New()
		c := launch.StartCore(t, network, server, t.TempDir())
		t.Cleanup(func() {
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})
		ctx, stop := context.WithCancel(context.Background())
		defer stop()
		list := observeSyncStatus(ctx, c.Services.Account)
		if rows, _ := list.read(t); len(rows) != 0 {
			t.Fatalf("before any link the list shows %d accounts; want none", len(rows))
		}

		var accounts []string
		for i, number := range []string{user, other} {
			done := app.LinkByCode(t, c.Services.Account, "Pairing code", number, server.AddPhone(number).EnterPairingCode)
			accounts = append(accounts, done.GetKind().GetComplete().GetAccountKey())
			rows, changes := list.read(t)
			if keys := listKeys(rows); !slices.Equal(keys, accounts) {
				t.Fatalf("after link %d the list shows %d accounts, in link order: %t; want each linked so far, in order",
					i+1, len(keys), slices.Equal(keys[:min(len(keys), i)], accounts[:min(len(keys), i)]))
			}
			if !slices.ContainsFunc(changes, func(change *corev1.RowChange) bool {
				return change.GetInsert() != nil && change.GetInsert().GetAfterKey() == findPreviousKey(accounts)
			}) {
				t.Errorf("link %d did not insert its account after the one linked before it", i+1)
			}
			row := rows[i]
			if row.GetNetworkName() != network.Connector.GetName().DisplayName ||
				row.GetState() != corev1.SyncState_SYNC_STATE_CONNECTED {
				t.Errorf("link %d's account reads network %q, %v; want its network's name, connected", i+1,
					row.GetNetworkName(), row.GetState())
			}
		}

		server.SetOffline(true)
		rows, changes := list.read(t)
		for i, row := range rows {
			if row.GetState() != corev1.SyncState_SYNC_STATE_RECONNECTING {
				t.Errorf("with the network gone, account %d reads %v; want reconnecting", i+1, row.GetState())
			}
		}
		if len(changes) != len(accounts) || slices.ContainsFunc(changes, func(change *corev1.RowChange) bool {
			return change.GetUpdate() == nil
		}) {
			t.Errorf("the dropped connections changed the list by %d changes; want an update to each account", len(changes))
		}

		if _, err := c.Services.Account.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: accounts[0]}); err != nil {
			t.Fatal(err)
		}
		rows, changes = list.read(t)
		if keys := listKeys(rows); !slices.Equal(keys, accounts[1:]) {
			t.Errorf("after the first account's unlink the list shows %d accounts; want the second alone", len(keys))
		}
		if !slices.ContainsFunc(changes, func(change *corev1.RowChange) bool {
			return change.GetRemove().GetKey() == accounts[0]
		}) {
			t.Error("the unlink did not remove the first account's row")
		}
	})
}

// syncStatusList is the accounts screen's list as an app keeps it from ObserveSyncStatus: the rows the last update
// left, and the changes since the test last read it.
type syncStatusList struct {
	mu      sync.Mutex
	rows    []*corev1.SyncStatusRow
	changes []*corev1.RowChange
	ended   error
	over    bool
}

func observeSyncStatus(ctx context.Context, account corev1.AccountService) *syncStatusList {
	l := &syncStatusList{}
	go func() {
		err := account.ObserveSyncStatus(ctx, &corev1.ObserveSyncStatusRequest{},
			func(update *corev1.ObserveSyncStatusResponse) error {
				l.applyUpdate(update)
				return nil
			})
		l.mu.Lock()
		l.ended, l.over = err, true
		l.mu.Unlock()
	}()
	return l
}

func (l *syncStatusList) applyUpdate(update *corev1.ObserveSyncStatusResponse) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if update.GetSnapshot() {
		l.rows = update.GetRows()
		return
	}
	l.changes = append(l.changes, update.GetChanges()...)
	for _, change := range update.GetChanges() {
		find := func(key string) int {
			return slices.IndexFunc(l.rows, func(r *corev1.SyncStatusRow) bool { return r.GetKey() == key })
		}
		switch {
		case change.GetRemove() != nil:
			l.rows = slices.Delete(l.rows, find(change.GetRemove().GetKey()), find(change.GetRemove().GetKey())+1)
		case change.GetInsert() != nil:
			l.rows = slices.Insert(l.rows, find(change.GetInsert().GetAfterKey())+1,
				update.GetRows()[change.GetInsert().GetRow()])
		case change.GetUpdate() != nil:
			row := update.GetRows()[change.GetUpdate().GetRow()]
			l.rows[find(row.GetKey())] = row
		}
	}
}

// read returns the list once every goroutine in the bubble waits, and the changes since the last read, failing t if
// the stream has ended.
func (l *syncStatusList) read(t *testing.T) ([]*corev1.SyncStatusRow, []*corev1.RowChange) {
	synctest.Wait()
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.over {
		t.Fatalf("ObserveSyncStatus ended: %v; want it to go on", l.ended)
	}
	changes := l.changes
	l.changes = nil
	return slices.Clone(l.rows), changes
}

func listKeys(rows []*corev1.SyncStatusRow) []string {
	keys := make([]string, 0, len(rows))
	for _, row := range rows {
		keys = append(keys, row.GetKey())
	}
	return keys
}

// findPreviousKey returns the key of the account linked before the last of accounts, or "" for the first.
func findPreviousKey(accounts []string) string {
	if len(accounts) < 2 {
		return ""
	}
	return accounts[len(accounts)-2]
}
