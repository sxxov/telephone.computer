package account

import (
	"context"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
)

// Unlink unlinks the account req names (unlinkAccount). A key that names no account unlinks nothing. An account whose
// logout ended before its erase did, as when the process died between them, has only its rows left, which the key
// still finds. The unlink runs to its end once begun, whatever becomes of the call.
func (s *Service) Unlink(ctx context.Context, req *corev1.UnlinkRequest) (*corev1.UnlinkResponse, error) {
	br, err := s.loadBridge()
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
		if err != nil || found == "" {
			return &corev1.UnlinkResponse{}, err
		}
		login = networkid.UserLoginID(found)
	}
	return &corev1.UnlinkResponse{}, unlinkAccount(ctx, br, st, login)
}

// unlinkAccount is the one way an account goes: through bridgev2's logout, which has the network forget this device
// and deletes the account's chats as cleanup_on_logout says (bridge.BuildConfig), each through the Matrix side's
// erase; then core.sqlite's erase of what is left of the account's rows, and of the people only its chats named.
func unlinkAccount(ctx context.Context, br *bridgev2.Bridge, st *store.Store, login networkid.UserLoginID) error {
	if ul := br.GetCachedUserLoginByID(login); ul != nil {
		ul.Delete(ctx, status.BridgeState{StateEvent: status.StateLoggedOut},
			bridgev2.DeleteOpts{LogoutRemote: true, BlockingCleanup: true})
	}
	return st.DeleteAccount(ctx, br.Network.GetName().NetworkID, string(login))
}
