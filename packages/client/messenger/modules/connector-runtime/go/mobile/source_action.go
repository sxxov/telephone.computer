package mobile

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// One tap of the person on a chat's source (M14): leave a group, ask for its
// invite link, react to a message, star one, delete one for themselves. Each
// is one request over the account's open connection, made at the person's
// word and never repeated by the runtime. It runs under the platform policy
// like a send (C130): an account the policy holds back answers "unavailable"
// with nothing done, and an action that changes the source goes through the
// send gate, one at a time and spaced from the last send to another chat.

const actionTimeout = nativeActionTimeoutMs * time.Millisecond

// actionTarget is what one action runs against: the account's login, the
// chat's portal and room features, and for WhatsApp the capture of its client.
type actionTarget struct {
	login    *bridgev2.UserLogin
	portal   *database.Portal
	features *event.RoomFeatures
	capture  *whatsAppCapture
}

// groupJID is the WhatsApp group the action names, or a refusal for any other
// chat.
func (target actionTarget) groupJID() (types.JID, error) {
	jid, err := waid.ParsePortalID(target.portal.ID)
	if err != nil || jid.Server != types.GroupServer {
		return types.JID{}, refused("not a group chat")
	}
	return jid, nil
}

// waitForTurn waits for a chat's turn at the send gate, bounded by
// sendQueueWait on the gate's clock, and returns the function that gives the
// gate back; sent says whether the action reached the source, which is what
// starts the next spacing.
func (runtime *Runtime) waitForTurn(chat chatRef) (func(sent bool), error) {
	ctx, cancel := context.WithCancel(runtime.policy.ctx)
	expired := runtime.gate.clock.After(sendQueueWait)
	go func() {
		select {
		case <-expired:
			cancel()
		case <-ctx.Done():
		}
	}()
	leave, err := runtime.gate.enter(ctx, chat)
	cancel()
	if err != nil {
		if runtime.policy.ctx.Err() != nil {
			return nil, errClosedSend
		}
		return nil, errors.Join(errSendUnavailable, err)
	}
	// The state may have changed while the action waited.
	if runtime.policy.held(chat.AccountID) {
		leave(false)
		return nil, errors.Join(errSendUnavailable, errAccountHeld)
	}
	return leave, nil
}

// admitAction checks that an action's handle is current and that the account
// can take it now, and registers it as the account's operation in flight, so a
// send never runs beside it and Close can cancel it. The returned function
// ends the registration.
func (runtime *Runtime) admitAction(connectionID, generation string, chat chatRef) (actionTarget, context.Context, func(), error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	var target actionTarget
	if runtime.closed || chat.Network != runtime.network || connectionID != runtime.connectionID || generation != runtime.generation {
		return target, nil, nil, errClosedSend
	}
	login := runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(chat.AccountID))
	if login == nil || login.Client == nil || login.User == nil || login.User.MXID != localmatrix.OwnerID {
		return target, nil, nil, refused("foreign or unlinked account")
	}
	target.login = login
	ctx, cancel := context.WithTimeout(context.Background(), actionTimeout)
	var release func()
	var err error
	if metaNetwork(runtime.network) {
		release, err = runtime.holdMetaAccount(chat.AccountID, cancel)
	} else {
		release, err = runtime.holdWhatsAppAccount(connectionID, generation, chat.AccountID, cancel, &target)
	}
	if err != nil {
		cancel()
		return target, nil, nil, err
	}
	runtime.sendActive.Add(1)
	return target, ctx, func() {
		cancel()
		release()
		runtime.sendActive.Done()
	}, nil
}

// holdMetaAccount registers a Messenger or Instagram account's operation.
func (runtime *Runtime) holdMetaAccount(accountID string, cancel context.CancelFunc) (func(), error) {
	if !runtime.metaOnline.isSynced(accountID) {
		return nil, errors.Join(errSendUnavailable, errors.New("account is not connected"))
	}
	if _, busy := runtime.metaSendOps[accountID]; busy {
		return nil, errors.Join(errSendUnavailable, errors.New("source send busy"))
	}
	if runtime.metaSendOps == nil {
		runtime.metaSendOps = make(map[string]context.CancelFunc)
	}
	runtime.metaSendOps[accountID] = cancel
	return func() {
		runtime.mu.Lock()
		delete(runtime.metaSendOps, accountID)
		runtime.mu.Unlock()
	}, nil
}

// holdWhatsAppAccount registers a WhatsApp account's operation and captures
// its client for the action.
func (runtime *Runtime) holdWhatsAppAccount(connectionID, generation, accountID string, cancel context.CancelFunc, target *actionTarget) (func(), error) {
	capture, err := runtime.sendCapture(connectionID, generation, accountID)
	if err != nil {
		return nil, errors.Join(errSendUnavailable, err)
	}
	if capture.ownerID != string(localmatrix.OwnerID) || capture.bridgeID != localmatrix.WhatsAppBridgeID {
		return nil, refused("foreign send account")
	}
	if _, busy := runtime.sendOps[capture.inner]; busy {
		return nil, errors.Join(errSendUnavailable, errors.New("source send busy"))
	}
	if runtime.sendOps == nil {
		runtime.sendOps = make(map[*whatsmeow.Client]context.CancelFunc)
	}
	runtime.sendOps[capture.inner] = cancel
	target.capture = &capture
	return func() {
		runtime.mu.Lock()
		delete(runtime.sendOps, capture.inner)
		runtime.mu.Unlock()
	}, nil
}

// actionStatus names how an action ended, for the log.
func actionStatus(err error) string {
	switch {
	case err == nil:
		return "done"
	case errors.Is(err, errSendUnavailable):
		return "unavailable"
	case errors.Is(err, errSendRefused):
		return "refused"
	}
	return "error"
}

// runSourceAction runs one action on a chat's source. `writes` is true for an
// action that changes what the source holds, which goes through the send gate;
// asking for an invite link does not. The chat's portal and room features are
// loaded first, and an action's refusal of the chat is answered before the
// source is asked.
func (runtime *Runtime) runSourceAction(connectionID, generation string, chat chatRef, kind string, writes bool, run func(ctx context.Context, target actionTarget) error) (resultErr error) {
	started := time.Now()
	defer func() {
		mediaLog(runtime.network)("chat.action", devicesync.Fields{"kind": kind, "status": actionStatus(resultErr),
			"durationMs": time.Since(started).Milliseconds()})
	}()
	if runtime.policy.ctx.Err() != nil {
		return errClosedSend
	}
	if runtime.policy.held(chat.AccountID) {
		return errors.Join(errSendUnavailable, errAccountHeld)
	}
	reached := false
	if writes {
		leave, err := runtime.waitForTurn(chat)
		if err != nil {
			return err
		}
		defer func() { leave(reached) }()
	}
	target, ctx, finish, err := runtime.admitAction(connectionID, generation, chat)
	if err != nil {
		return err
	}
	defer finish()
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	if target.portal, err = runtime.plainSendPortal(ctx, key); err != nil {
		return err
	}
	target.features = target.login.Client.GetCapabilities(ctx, &bridgev2.Portal{Bridge: runtime.bridge, Portal: target.portal})
	err = run(ctx, target)
	reached = !errors.Is(err, errSendUnavailable) && !errors.Is(err, errSendRefused)
	if isRateLimited(err) {
		runtime.policy.rateLimited(chat.AccountID)
	}
	return err
}

// sourceRefusal sorts an error of the source's answer: a request it refuses
// for good (not authorized, forbidden, no such group or item) is a refusal,
// and anything else stays the error it was.
func sourceRefusal(err error) error {
	switch {
	case errors.Is(err, whatsmeow.ErrIQNotAuthorized), errors.Is(err, whatsmeow.ErrIQForbidden), errors.Is(err, whatsmeow.ErrIQNotFound),
		errors.Is(err, whatsmeow.ErrGroupInviteLinkUnauthorized), errors.Is(err, whatsmeow.ErrNotInGroup), errors.Is(err, whatsmeow.ErrGroupNotFound):
		return refused("the source refused it")
	}
	return err
}

// actionOutcome answers an action: done, or that the source cannot take it now
// (unavailable) or ever (refused); any other error fails the call.
func actionOutcome(err error) (string, error) {
	switch {
	case err == nil:
		return "done", nil
	case errors.Is(err, errSendUnavailable):
		return "unavailable", nil
	case errors.Is(err, errSendRefused):
		return "refused", nil
	}
	return "", err
}
