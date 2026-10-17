package mobile

import (
	"context"
	"errors"
	"math"
	"sync"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"maunium.net/go/mautrix/bridgev2"
	"telephone.computer/connector-runtime/localmatrix"
)

type whatsAppCapture struct {
	login                        *bridgev2.UserLogin
	inner                        *whatsmeow.Client
	accountID, ownerID, bridgeID string
	version                      uint64
	deviceID                     uint16
	ownPN, ownLID                types.JID
	changeHandlerID              uint32
	// policyHandlerID is the handler that feeds the platform policy (whatsapp_policy.go).
	policyHandlerID uint32
}

type nativeWhatsAppConnector struct {
	*wa.WhatsAppConnector
	loadMu        sync.Mutex
	mu            sync.RWMutex
	version       uint64
	captures      map[string]whatsAppCapture
	seen          map[string]struct{}
	historyStore  *localmatrix.Store
	historyCtx    context.Context
	historyClosed bool
	observers     map[string]*whatsAppHistoryObserver
	changed       func()
	// reconnected hears each time an account's connection to WhatsApp is up
	// again (set once with changed, before the bridge starts).
	reconnected func()
	offline     sourceOffline
	// policy hears each account's events, and lastDataAt names the newest
	// time the store heard from an account (set once, before the bridge starts).
	policy     *accountPolicy
	lastDataAt func(accountID string) time.Time
}

func newNativeWhatsAppConnector() *nativeWhatsAppConnector {
	return &nativeWhatsAppConnector{WhatsAppConnector: &wa.WhatsAppConnector{}, captures: make(map[string]whatsAppCapture), seen: make(map[string]struct{}), observers: make(map[string]*whatsAppHistoryObserver)}
}

func (source *nativeWhatsAppConnector) LoadUserLogin(ctx context.Context, login *bridgev2.UserLogin) error {
	source.loadMu.Lock()
	var detach []*whatsAppHistoryObserver
	var detachChanges []whatsAppCapture
	defer func() {
		source.loadMu.Unlock()
		for _, capture := range detachChanges {
			if capture.changeHandlerID != 0 {
				capture.inner.RemoveEventHandler(capture.changeHandlerID)
			}
			if capture.policyHandlerID != 0 {
				capture.inner.RemoveEventHandler(capture.policyHandlerID)
			}
		}
		for _, observer := range detach {
			observer.capture.inner.RemoveEventHandler(observer.handlerID)
			observer.active.Wait()
		}
	}()
	if login == nil || login.UserLogin == nil {
		return errors.New("invalid source login load")
	}
	accountID, ownerID, bridgeID := string(login.ID), string(login.UserMXID), string(login.BridgeID)
	if old, ok := source.captures[accountID]; ok {
		detachChanges = append(detachChanges, old)
	}
	if old := source.observers[accountID]; old != nil {
		old.cancel()
		detach = append(detach, old)
	}
	_, seen := source.seen[accountID]
	source.seen[accountID] = struct{}{}
	first := !seen && login.Client == nil
	var deviceID uint16
	if first {
		metadata, ok := login.Metadata.(*waid.UserLoginMetadata)
		if !ok || metadata == nil || ownerID != string(localmatrix.OwnerID) || bridgeID != localmatrix.WhatsAppBridgeID {
			return errors.New("foreign source login custody")
		}
		deviceID = metadata.WADeviceID
	}
	source.mu.Lock()
	delete(source.captures, accountID)
	delete(source.observers, accountID)
	if source.historyClosed {
		source.mu.Unlock()
		return errors.New("source runtime closed")
	}
	if source.version == math.MaxUint64 {
		clear(source.captures)
		source.mu.Unlock()
		return errors.New("source capture generation exhausted")
	}
	source.version++
	version := source.version
	source.mu.Unlock()
	if err := source.WhatsAppConnector.LoadUserLogin(ctx, login); err != nil {
		return err
	}
	if !first {
		return nil
	}
	client, ok := login.Client.(*wa.WhatsAppClient)
	if !ok {
		return errors.New("unexpected source login client")
	}
	if ownerID != string(localmatrix.OwnerID) || bridgeID != localmatrix.WhatsAppBridgeID {
		return errors.New("foreign source login custody")
	}
	if client.Client == nil {
		return nil
	}
	expected := waid.ParseUserLoginID(login.ID, deviceID)
	if deviceID == 0 || client.UserLogin != login || client.Main != source.WhatsAppConnector ||
		client.Device == nil || client.Client.Store != client.Device || client.Device.ID == nil || client.Device.Deleted ||
		client.JID != expected || *client.Device.ID != expected || waid.MakeUserLoginID(*client.Device.ID) != login.ID {
		return errors.New("source device identity unavailable")
	}
	capture := whatsAppCapture{login: login, inner: client.Client, accountID: accountID, ownerID: ownerID, bridgeID: bridgeID, version: version, deviceID: deviceID,
		ownPN: expected.ToNonAD(), ownLID: client.Device.GetLID().ToNonAD()}
	if source.changed != nil {
		capture.changeHandlerID = capture.inner.AddEventHandlerWithSuccessStatus(func(raw any) bool {
			switch evt := raw.(type) {
			case *events.Star:
				source.recordStar(accountID, evt)
				return true
			case *events.OfflineSyncCompleted:
				source.offline.set(accountID, true)
				return true
			case *events.Disconnected:
				source.offline.set(accountID, false)
				return true
			case *events.LoggedOut:
				source.offline.logOut(accountID)
				return true
			case *events.Connected:
				// The connection to WhatsApp is up again, a start or a return of the
				// network: not a change of what is held, but the hard trigger.
				source.whenCurrent(accountID, version, source.reconnected)
				return true
			case *events.Message, *events.DeleteForMe:
			default:
				return true
			}
			source.whenCurrent(accountID, version, source.changed)
			return true
		})
	}
	source.watchPolicy(&capture)
	var observer *whatsAppHistoryObserver
	if version <= math.MaxInt64 && source.historyStore != nil && source.historyCtx.Err() == nil {
		readCtx, cancel := context.WithTimeout(source.historyCtx, whatsAppHistoryCallbackLimit)
		epoch, err := source.historyStore.ReadWhatsAppHistoryEpoch(readCtx, accountID)
		cancel()
		if err == nil {
			observerCtx, observerCancel := context.WithCancel(source.historyCtx)
			observer = &whatsAppHistoryObserver{
				capture: capture, scope: localmatrix.WhatsAppHistoryScope{AccountID: accountID, LinkEpoch: epoch, CaptureGeneration: int64(version)},
				self: expected.ToNonAD(), ctx: observerCtx, cancel: observerCancel,
			}
			observer.handlerID = capture.inner.AddEventHandlerWithSuccessStatus(func(raw any) bool {
				_ = source.handleWhatsAppHistoryEvent(observer, raw)
				return true
			})
		}
	}
	source.mu.Lock()
	defer source.mu.Unlock()
	if source.version != version || source.historyClosed {
		detachChanges = append(detachChanges, capture)
		if observer != nil {
			observer.cancel()
			detach = append(detach, observer)
		}
		return errors.New("source login load superseded")
	}
	source.captures[accountID] = capture
	source.offline.linked(accountID)
	if observer != nil {
		if observer.ctx.Err() == nil {
			source.observers[accountID] = observer
		} else {
			observer.cancel()
			detach = append(detach, observer)
		}
	}
	return nil
}

// whenCurrent runs hint if this capture is still the account's current one and
// the source is open. It does not wait: an event that arrives while the login
// loads again is dropped, as a message's is.
func (source *nativeWhatsAppConnector) whenCurrent(accountID string, version uint64, hint func()) {
	if hint == nil || !source.mu.TryRLock() {
		return
	}
	defer source.mu.RUnlock()
	current, ok := source.captures[accountID]
	if ok && !source.historyClosed && current.version == version {
		hint()
	}
}

func (source *nativeWhatsAppConnector) capture(accountID string) (whatsAppCapture, error) {
	source.mu.RLock()
	defer source.mu.RUnlock()
	capture, ok := source.captures[accountID]
	if !ok || !capture.inner.IsLoggedIn() || !capture.inner.IsConnected() {
		return whatsAppCapture{}, errors.New("source unavailable for local preparation")
	}
	return capture, nil
}

// Caller retains mu.RLock through commit. Only these owned fields and safe inner
// predicates are read: upstream login/client pointers and BridgeState are mutable.
func (source *nativeWhatsAppConnector) current(capture whatsAppCapture) bool {
	saved, ok := source.captures[capture.accountID]
	return ok && saved == capture && capture.inner.IsLoggedIn() && capture.inner.IsConnected()
}
