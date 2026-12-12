package account

import (
	"context"
	"database/sql"
	"errors"
	"slices"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
)

// Unlink unlinks the account req names. The unlink continues if the caller cancels. An account whose logout was
// interrupted can still be found by its key until the core store erase commits. Once no account on the network
// remains, its file goes whole, as the bridge restarts (restartBridge): bridgev2 deletes no contact (ghost), so their
// names go only so, and with every portal one account's (SplitPortals) nothing else in the file outlives its account.
// A drop that fails is the unlink's error, and the file then waits for the network's next last account to go.
func (s *Service) Unlink(ctx context.Context, req *corev1.UnlinkRequest) (*corev1.UnlinkResponse, error) {
	br, db, err := s.loadBridge()
	if err != nil {
		return nil, err
	}
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	ctx = context.WithoutCancel(ctx)
	var login networkid.UserLoginID
	if ul := bridge.FindLogin(br, req.GetAccountKey()); ul != nil {
		login = ul.ID
	} else {
		found, err := st.FindAccountLogin(ctx, br.Network.GetName().NetworkID, req.GetAccountKey())
		if err != nil {
			return nil, err
		}
		login = networkid.UserLoginID(found)
	}
	outcome, err := s.unlinkAccount(ctx, br, db, st, login)
	// The restart ends the link runs and waits for them, and a run that unlinks a late account holds unlinkMu, so the
	// drop runs after unlinkAccount has let it go. A key that named no login dropped nothing, so it restarts nothing:
	// bridgev2 loses a stop that comes before the loops a start began are running.
	if login != "" && len(br.GetAllCachedUserLogins()) == 0 {
		err = errors.Join(err, s.restartBridge(ctx, s.Close, true))
	}
	if err != nil {
		return nil, err
	}
	return &corev1.UnlinkResponse{Outcome: outcome}, nil
}

// unlinkAccount gives bridgev2 the login so it can ask the network to forget this device and clean up its portals.
// One core.sqlite erase then takes the account's rows and the people only its chats named.
func (s *Service) unlinkAccount(ctx context.Context, br *bridgev2.Bridge, db *sql.DB, st *store.Store,
	login networkid.UserLoginID,
) (corev1.UnlinkOutcome, error) {
	s.unlinkMu.Lock()
	defer s.unlinkMu.Unlock()

	outcome := corev1.UnlinkOutcome_UNLINK_OUTCOME_UNLINKED_HERE_ONLY
	if login == "" {
		// A failed checkpoint may have left frames from an unlink whose core rows are already gone.
		return outcome, store.CheckpointNetworkWAL(ctx, db)
	}
	network := br.Network.GetName().NetworkID
	if ul := br.GetCachedUserLoginByID(login); ul != nil {
		// LogoutRemote has no result. A connection can still drop before the request reaches the network.
		if bridge.IsLoginConnected(ul) {
			outcome = corev1.UnlinkOutcome_UNLINK_OUTCOME_UNLINKED
		}
		ul.Delete(ctx, status.BridgeState{StateEvent: status.StateLoggedOut},
			bridgev2.DeleteOpts{LogoutRemote: true, BlockingCleanup: true})
	} else if err := deleteLoggedOutPortals(ctx, br, login); err != nil {
		return corev1.UnlinkOutcome_UNLINK_OUTCOME_UNSPECIFIED, err
	}
	err := st.DeleteAccount(ctx, network, string(login))
	return outcome, errors.Join(err, store.CheckpointNetworkWAL(ctx, db))
}

// deleteLoggedOutPortals finishes cleanup if logout deleted the login before its portals. Their room IDs must go
// before SQLite can reuse the chat IDs they name.
func deleteLoggedOutPortals(ctx context.Context, br *bridgev2.Bridge, login networkid.UserLoginID) error {
	portals, err := br.GetAllPortalsWithMXID(ctx)
	if err != nil {
		return err
	}
	portals = slices.DeleteFunc(portals, func(portal *bridgev2.Portal) bool { return portal.Receiver != login })
	bridgev2.DeleteManyPortals(ctx, portals, func(_ *bridgev2.Portal, _ bool, cleanupErr error) {
		err = errors.Join(err, cleanupErr)
	})
	return err
}
