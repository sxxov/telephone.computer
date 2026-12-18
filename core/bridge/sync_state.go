package bridge

import (
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// ConvertSyncState returns how the user reads a login's connection in a bridge state. Signed out is unlinked, since
// only the user's own new link ends it. A state that concerns the bridge rather than a login, and none reported yet
// (""), read as connecting, as the login is until its first report says otherwise. Paused and waiting for the network
// are the lifecycle's to say, never a bridge state's. The switch names every state mautrix declares, so the exhaustive
// lint fails on one it adds until it is placed here.
func ConvertSyncState(state status.BridgeStateEvent) corev1.SyncState {
	switch state {
	case status.StateBackfilling:
		return corev1.SyncState_SYNC_STATE_SYNCING
	case status.StateConnected:
		return corev1.SyncState_SYNC_STATE_CONNECTED
	case status.StateTransientDisconnect, status.StateUnknownError:
		return corev1.SyncState_SYNC_STATE_RECONNECTING
	case status.StateBadCredentials, status.StateLoggedOut, status.StateUnconfigured:
		return corev1.SyncState_SYNC_STATE_UNLINKED
	case status.StateConnecting, status.StateStarting, status.StateRunning, status.StateBridgeUnreachable:
		return corev1.SyncState_SYNC_STATE_CONNECTING
	}
	return corev1.SyncState_SYNC_STATE_CONNECTING
}
