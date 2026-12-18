package store

import (
	"context"
	"time"

	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// ObserveAccounts streams every linked account and how its connection stands, as AccountService.ObserveSyncStatus
// does: in the order the accounts were linked, as a snapshot and then keyed changes as a link records an account, a
// bridge report changes its state or name, and an unlink erases it. networks names each network by its id, as its
// connector names itself. convertState reads an account's last bridge state; it is the Matrix side's mapping, which
// this package sits below.
func (s *Store) ObserveAccounts(ctx context.Context, networks map[string]string,
	convertState func(status.BridgeStateEvent) corev1.SyncState, send func(*corev1.ObserveSyncStatusResponse) error,
) error {
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, _ time.Time) ([]*corev1.SyncStatusRow,
		time.Time, error) {
		accounts, err := q.ListAccounts(ctx)
		if err != nil {
			return nil, time.Time{}, err
		}
		rows := make([]*corev1.SyncStatusRow, len(accounts))
		for i, account := range accounts {
			rows[i] = &corev1.SyncStatusRow{Key: canon.FormatAccountKey(account.Network, account.LoginID),
				NetworkName: networks[account.Network], AccountName: account.Name,
				State: convertState(status.BridgeStateEvent(account.State))}
		}
		return rows, time.Time{}, nil
	}, corev1.NewObserveSyncStatusResponse, send)
}
