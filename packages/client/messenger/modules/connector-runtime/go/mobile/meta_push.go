package mobile

import (
	"context"
	"errors"
	"sync/atomic"
	"time"

	"go.mau.fi/mautrix-meta/pkg/instameow"
	"go.mau.fi/mautrix-meta/pkg/messagix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	devicesync "telephone.computer/connector-runtime/sync"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/notify"
)

// Instagram and Messenger push (M9). mautrix-meta offers both networks'
// push through bridgev2's PushableNetworkAPI: web push (VAPID, the legacy
// aesgcm encoding) that the source posts to the endpoint registered with it,
// which is the notification relay's endpoint exactly as for WhatsApp. The
// relay and the Android receiver are network-neutral, so a Meta push reaches
// the phone as the same FCM data message and wakes the same pass. Two things
// differ from WhatsApp, and this file holds them:
//
//   - The web client is built, and signed in with the page it loads, when the
//     account first connects (igconnector ensureIGClient, connector
//     ensureMessagixClient). A registration made before that has no client, so
//     it waits for the first connection and the connection makes it.
//   - Neither source reports "everything queued has been delivered" outside
//     its own background mode, so a pass waits for the connection (the bridge
//     state CONNECTED) and then for the store to stay quiet for longer.

// metaQuiet is how long the store must stay unchanged, after the account
// reports CONNECTED, before a Meta pass reads. Both sources report CONNECTED
// when the socket is up and deliver the backlog after it (igconnector
// handleIGEvent sets catchingUpTo after Connected), so the quiet window
// stands in for the catch-up point WhatsApp reports; every stored message
// restarts it. The value is a first estimate, to measure with real accounts.
const metaQuiet = 3 * time.Second

// sourcePushTimeout bounds one account's registration with its source: a
// request to Meta's servers over a phone's network.
const sourcePushTimeout = 20 * time.Second

func metaNetwork(network string) bool {
	return network == "instagram" || network == "facebook_messenger"
}

func pushQuietFor(network string) time.Duration {
	if metaNetwork(network) {
		return metaQuiet
	}
	return notify.Quiet
}

// passQuiet is the quiet window of a push pass now: a Meta runtime with no
// linked account has no backlog to wait for.
func (runtime *Runtime) passQuiet() time.Duration {
	if metaNetwork(runtime.network) && len(runtime.bridge.GetAllCachedUserLogins()) == 0 {
		return notify.Quiet
	}
	return runtime.pushQuiet
}

// sourcePush holds what the runtime remembers of the app's registration: the
// relay's endpoint, a secret URL kept in memory only, and the context that
// ends a registration still running when the runtime closes.
type sourcePush struct {
	endpoint atomic.Pointer[string]
	ctx      context.Context
	cancel   context.CancelFunc
}

func newSourcePush() sourcePush {
	ctx, cancel := context.WithCancel(context.Background())
	return sourcePush{ctx: ctx, cancel: cancel}
}

type pushOutcome int

const (
	pushRegistered pushOutcome = iota
	pushUnsupported
	pushLoggedOut
	// pushNotReady is an account whose connection is not up yet: its first
	// connection registers it.
	pushNotReady
)

var errSourcePushRefused = errors.New("source push registration failed")

// registerLoginPush hands the relay's endpoint to one account's source. The
// source's own error may echo the request, so only the outcome leaves.
func (runtime *Runtime) registerLoginPush(ctx context.Context, login *bridgev2.UserLogin, endpoint string) (pushOutcome, error) {
	pushable, ok := login.Client.(bridgev2.PushableNetworkAPI)
	if !ok || pushable.GetPushConfigs() == nil || pushable.GetPushConfigs().Web == nil {
		return pushUnsupported, nil
	}
	if metaNetwork(runtime.network) && !runtime.metaOnline.isSynced(string(login.ID)) {
		return pushNotReady, nil
	}
	err := pushable.RegisterPushNotifications(ctx, bridgev2.PushTypeWeb, endpoint)
	switch {
	case err == nil:
		return pushRegistered, nil
	case errors.Is(err, bridgev2.ErrNotLoggedIn):
		// The source logged this account out; it pushes nothing until the owner links it again.
		return pushLoggedOut, nil
	case errors.Is(err, messagix.ErrClientIsNil), errors.Is(err, instameow.ErrClientIsNil):
		return pushNotReady, nil
	}
	return pushUnsupported, errSourcePushRefused
}

// observeSourceStatus follows each Meta account's connection from the bridge
// states mautrix-meta sends (Messenger merges its two sockets into the worst
// case, so CONNECTED means both are up). It runs on the bridge's state
// goroutine and does not block.
func (runtime *Runtime) observeSourceStatus(change localmatrix.BridgeStatus) {
	if !metaNetwork(runtime.network) {
		return
	}
	runtime.observeMetaPolicy(change)
	account := change.AccountID
	switch change.State {
	case status.StateConnected:
		runtime.metaOnline.linked(account)
		runtime.metaOnline.set(account, true)
		runtime.registerPushOnConnect(account)
		runtime.sourceReconnected()
	case status.StateConnecting, status.StateTransientDisconnect:
		runtime.metaOnline.linked(account)
		runtime.metaOnline.set(account, false)
	case status.StateBadCredentials, status.StateLoggedOut, status.StateUnknownError:
		// The source will hand over nothing until the owner acts or its own
		// retry (a minute or more away) succeeds, so a pass does not wait for it.
		runtime.metaOnline.logOut(account)
	}
}

// registerPushOnConnect registers the remembered endpoint with an account
// that has just connected, whether the app asked before or after: every
// connection signs in again, and a registration needs that session.
func (runtime *Runtime) registerPushOnConnect(accountID string) {
	endpoint := runtime.sourcePush.endpoint.Load()
	if endpoint == nil {
		return
	}
	login := runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(accountID))
	if login == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(runtime.sourcePush.ctx, sourcePushTimeout)
		defer cancel()
		outcome, err := runtime.registerLoginPush(ctx, login, *endpoint)
		state, code := "registered", ""
		switch {
		case err != nil:
			state, code = "failed", "register_failed"
		case outcome == pushLoggedOut:
			state = "logged_out"
		case outcome != pushRegistered:
			state = "skipped"
		}
		if runtime.sourcePush.ctx.Err() == nil {
			mediaLog(runtime.network)("push.source_registration", devicesync.Fields{"state": state, "code": code})
		}
	}()
}

// metaCaughtUp closes once every linked Meta account has connected since it
// last (re)connected, or gave up. Other sources have no such point.
func (runtime *Runtime) metaCaughtUp(ctx context.Context) <-chan struct{} {
	if !metaNetwork(runtime.network) {
		done := make(chan struct{})
		close(done)
		return done
	}
	logins := runtime.bridge.GetAllCachedUserLogins()
	accountIDs := make([]string, 0, len(logins))
	for _, login := range logins {
		accountIDs = append(accountIDs, string(login.ID))
	}
	return runtime.metaOnline.wait(ctx, accountIDs)
}
