package mobile

import (
	"context"
	"errors"
	"math"
	"sync"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix/bridgev2"
	"telephone.computer/connector-runtime/localmatrix"
)

type whatsAppCapture struct {
	login                        *bridgev2.UserLogin
	inner                        *whatsmeow.Client
	accountID, ownerID, bridgeID string
	version                      uint64
	deviceID                     uint16
}

type nativeWhatsAppConnector struct {
	*wa.WhatsAppConnector
	loadMu   sync.Mutex
	mu       sync.RWMutex
	version  uint64
	captures map[string]whatsAppCapture
	seen     map[string]struct{}
}

func newNativeWhatsAppConnector() *nativeWhatsAppConnector {
	return &nativeWhatsAppConnector{WhatsAppConnector: &wa.WhatsAppConnector{}, captures: make(map[string]whatsAppCapture), seen: make(map[string]struct{})}
}

func (source *nativeWhatsAppConnector) LoadUserLogin(ctx context.Context, login *bridgev2.UserLogin) error {
	source.loadMu.Lock()
	defer source.loadMu.Unlock()
	if login == nil || login.UserLogin == nil {
		return errors.New("invalid source login load")
	}
	accountID, ownerID, bridgeID := string(login.ID), string(login.UserMXID), string(login.BridgeID)
	_, seen := source.seen[accountID]
	source.seen[accountID] = struct{}{}
	first := !seen && login.Client == nil
	var deviceID uint16
	if first {
		metadata, ok := login.Metadata.(*waid.UserLoginMetadata)
		if !ok || metadata == nil || ownerID != string(localmatrix.OwnerID) || bridgeID != "telephone-whatsapp" {
			return errors.New("foreign source login custody")
		}
		deviceID = metadata.WADeviceID
	}
	source.mu.Lock()
	delete(source.captures, accountID)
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
	if ownerID != string(localmatrix.OwnerID) || bridgeID != "telephone-whatsapp" {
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
	capture := whatsAppCapture{login: login, inner: client.Client, accountID: accountID, ownerID: ownerID, bridgeID: bridgeID, version: version, deviceID: deviceID}
	source.mu.Lock()
	defer source.mu.Unlock()
	if source.version != version {
		return errors.New("source login load superseded")
	}
	source.captures[accountID] = capture
	return nil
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
