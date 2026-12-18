package bridge

import (
	"testing"

	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Every bridge state mautrix declares reads as one connection state, and so do none yet and one mautrix adds later.
func TestEachBridgeStateReadsAsOneConnectionState(t *testing.T) {
	t.Parallel()
	for state, want := range map[status.BridgeStateEvent]corev1.SyncState{
		"":                              corev1.SyncState_SYNC_STATE_CONNECTING,
		"A_STATE_MAUTRIX_ADDS_LATER":    corev1.SyncState_SYNC_STATE_CONNECTING,
		status.StateStarting:            corev1.SyncState_SYNC_STATE_CONNECTING,
		status.StateRunning:             corev1.SyncState_SYNC_STATE_CONNECTING,
		status.StateBridgeUnreachable:   corev1.SyncState_SYNC_STATE_CONNECTING,
		status.StateConnecting:          corev1.SyncState_SYNC_STATE_CONNECTING,
		status.StateBackfilling:         corev1.SyncState_SYNC_STATE_SYNCING,
		status.StateConnected:           corev1.SyncState_SYNC_STATE_CONNECTED,
		status.StateTransientDisconnect: corev1.SyncState_SYNC_STATE_RECONNECTING,
		status.StateUnknownError:        corev1.SyncState_SYNC_STATE_RECONNECTING,
		status.StateBadCredentials:      corev1.SyncState_SYNC_STATE_UNLINKED,
		status.StateLoggedOut:           corev1.SyncState_SYNC_STATE_UNLINKED,
		status.StateUnconfigured:        corev1.SyncState_SYNC_STATE_UNLINKED,
	} {
		t.Run(string(state), func(t *testing.T) {
			t.Parallel()
			if got := ConvertSyncState(state); got != want {
				t.Errorf("the state reads as %v; want %v", got, want)
			}
		})
	}
}
