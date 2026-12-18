package account

import (
	"context"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
)

// ObserveSyncStatus sends every linked account from core.sqlite in the order the accounts were linked, then its keyed
// changes as writes commit, until ctx ends. Each account reads as its last bridge state says (bridge's
// ConvertSyncState), and its network is named as the connector the core runs for it names itself. Whether the app is
// away or offline is the lifecycle's to say, so no row reads paused or waiting for the network.
func (s *Service) ObserveSyncStatus(ctx context.Context, _ *corev1.ObserveSyncStatusRequest,
	send func(*corev1.ObserveSyncStatusResponse) error,
) error {
	st, err := s.loadStore()
	if err != nil {
		return err
	}
	return st.ObserveAccounts(ctx, s.listNetworkNames(), bridge.ConvertSyncState, send)
}
