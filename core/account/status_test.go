package account

import (
	"database/sql"
	"errors"
	"testing"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
)

// Before Start the accounts list answers the store's read's own error, so the app tells a core not started yet from a
// failure.
func TestTheAccountsListBeforeStartAnswersTheStoresReadError(t *testing.T) {
	t.Parallel()
	errNotStarted := errors.New("not started")
	unstarted := New(func() (*bridgev2.Bridge, *sql.DB, error) { return nil, nil, errNotStarted },
		func() (*store.Store, error) { return nil, errNotStarted }, func() map[string]string { return nil }, nil, nil)
	err := unstarted.ObserveSyncStatus(t.Context(), &corev1.ObserveSyncStatusRequest{},
		func(*corev1.ObserveSyncStatusResponse) error { return nil })
	if !errors.Is(err, errNotStarted) {
		t.Errorf("ObserveSyncStatus before Start: %v; want the store's read's error", err)
	}
}
