package mobile

import (
	"context"
	"errors"
	mathrand "math/rand/v2"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// accountReadTimeout bounds the one read of an account's newest data time
// that starts its quiet count: a read of the local database.
const accountReadTimeout = 2 * time.Second

// startPolicy gives the runtime its platform policy: the account states and
// the send gate. A hint about a changed state goes out as a sync status
// change, which the app reads again.
func (runtime *Runtime) startPolicy() {
	ctx, cancel := context.WithCancel(context.Background())
	runtime.policyCancel = cancel
	runtime.policy = newAccountPolicy(ctx, devicesync.SystemClock, mathrand.Float64,
		func() { runtime.emitEvent("onSyncStatusChange", "") }, mediaLog(runtime.network))
	runtime.gate = newSendGate(devicesync.SystemClock, sendSpacing)
}

// lastDataAt reads when the store last heard from an account's source, for
// the account's quiet count to start from. It reads the local database, and a
// read that fails starts the count now.
func (runtime *Runtime) lastDataAt(accountID string) time.Time {
	ctx, cancel := context.WithTimeout(context.Background(), accountReadTimeout)
	defer cancel()
	at, err := localmatrix.ReadAccountLastDataAt(ctx, runtime.readers, runtime.network, accountID)
	if err != nil {
		runtime.policy.log("account.last_data_unreadable", devicesync.Fields{"code": "read_failed"})
		return time.Time{}
	}
	return at
}

// metaRestriction is the reason an error code of Messenger or Instagram
// restricts the account, or "" when the code does not: a checkpoint or
// challenge needs the person at the website, and a suspension ends the login.
func metaRestriction(code string) string {
	switch code {
	case "fb-checkpoint-required":
		return reasonMetaCheckpoint
	case "fb-challenge-required", "ig-challenge-required":
		return reasonMetaChallenge
	case "fb-account-suspended":
		return reasonMetaSuspended
	}
	return ""
}

// observeMetaPolicy applies one bridge state of a Messenger or Instagram
// account to the policy. A checkpoint, challenge or suspension restricts the
// account and ends its connection; the person finishes it on the website and
// links the account again themselves. A connection that comes up lifts it.
func (runtime *Runtime) observeMetaPolicy(change localmatrix.BridgeStatus) {
	if reason := metaRestriction(change.Error); reason != "" {
		runtime.policy.restrict(change.AccountID, reason, time.Time{})
		if login := runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(change.AccountID)); login != nil {
			go login.Disconnect()
		}
		return
	}
	if change.State == status.StateConnected {
		runtime.policy.connected(change.AccountID)
	}
}

func accountStatusResponse(state accountState) accountStatus {
	response := accountStatus{State: state.State}
	if state.Reason != "" {
		response.Reason = &state.Reason
	}
	if !state.RetryAt.IsZero() {
		at := state.RetryAt.UTC().Format(time.RFC3339Nano)
		response.RetryAt = &at
	}
	return response
}

// nativeReadAccountStatus answers how the platform policy treats one
// account. It reads memory only and never touches the source.
func (runtime *Runtime) nativeReadAccountStatus(request readAccountStatusRequest) (accountStatus, error) {
	if request.Network != runtime.network || request.ConnectionID != runtime.connectionID ||
		request.Generation != runtime.generation || runtime.readsClosed.Load() {
		return accountStatus{}, errors.New("stale or foreign local connector handle")
	}
	return accountStatusResponse(runtime.policy.status(request.AccountID)), nil
}
