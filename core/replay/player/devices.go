package player

import (
	"fmt"
	"path/filepath"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/util/keys"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"
)

// LinkDevice is a whatsmeow client of a companion device that user's phone linked: it logs in on connecting, and
// reaches the player for its socket and its media. Its device is stored as pairing leaves it, in whatsmeow's own store
// on a SQLite file of its own in the player's folder. It is disconnected when the reporter's user is done, before the
// player closes.
func (s *Server) LinkDevice(user string) (*whatsmeow.Client, error) {
	container, err := s.openDeviceContainer()
	if err != nil {
		return nil, err
	}
	device := container.NewDevice()
	if err := s.saveLinkedDevice(device, types.NewADJID(user, types.WhatsAppDomain, 1), keys.NewKeyPair()); err != nil {
		return nil, err
	}
	return s.openClient(device), nil
}

// LinkDeviceWithLID is a LinkDevice companion of user's account whose LID, the account's with the companion's device,
// is lid: the companion gets that LID at login, and the account's phone (device 0, a Phone that pairs nothing) links
// it, so it can send to the companion and opens what the companion sends it.
func (s *Server) LinkDeviceWithLID(user string, lid types.JID) (*whatsmeow.Client, error) {
	phone, err := s.makePhone(user, lid)
	if err != nil {
		return nil, err
	}
	container, err := s.openDeviceContainer()
	if err != nil {
		return nil, err
	}
	device := container.NewDevice()
	jid := types.JID{User: user, Device: lid.Device, Server: types.DefaultUserServer}
	if err := s.saveLinkedDevice(device, jid, phone.store.IdentityKey); err != nil {
		return nil, err
	}
	if err := phone.linkCompanion(jid, buildCompanionBundle(device, lid)); err != nil {
		return nil, fmt.Errorf("player: %w", err)
	}
	return s.openClient(device), nil
}

// saveLinkedDevice stores device as jid, linked by phone, the account's identity. A linked device uploaded its first
// batch of prekeys as it paired, so the player holds a batch of them.
func (s *Server) saveLinkedDevice(device *store.Device, jid types.JID, phone *keys.KeyPair) error {
	s.mu.Lock()
	s.prekeys[jid] = whatsmeow.WantedPreKeyCount
	s.saved[jid] = true
	s.mu.Unlock()
	device.ID = &jid
	account, err := signDeviceAccount(phone, device.IdentityKey.Pub[:])
	if err == nil {
		account.DeviceSignature = signParts(device.IdentityKey, whatsmeow.AdvDeviceSignaturePrefix, account.Details,
			device.IdentityKey.Pub[:], account.AccountSignatureKey)
		device.Account = account
		err = device.Save(s.ctx)
	}
	if err != nil {
		return fmt.Errorf("player: %w", err)
	}
	return nil
}

// OpenUnlinkedDevice is a whatsmeow client of a new companion device, which no phone has linked yet: on connecting it
// asks to pair, and the player offers it a pairing, which its Phone completes. It reaches the player as Linked's does.
func (s *Server) OpenUnlinkedDevice() (*whatsmeow.Client, error) {
	container, err := s.openDeviceContainer()
	if err != nil {
		return nil, err
	}
	return s.openClient(container.NewDevice()), nil
}

// openDeviceContainer is whatsmeow's device store on a SQLite file of its own in the player's folder, numbered in the
// order the player opens them, closed when the reporter's user is done.
func (s *Server) openDeviceContainer() (*sqlstore.Container, error) {
	s.mu.Lock()
	s.stores++
	name := fmt.Sprintf("device-%d.sqlite", s.stores)
	s.mu.Unlock()
	container, err := sqlstore.New(s.ctx, "sqlite3", "file:"+filepath.Join(s.dir, name)+"?_foreign_keys=on",
		waLog.Noop)
	if err != nil {
		return nil, fmt.Errorf("player: %w", err)
	}
	s.reporter.RegisterCleanup(func() {
		if err := container.Close(); err != nil {
			s.reporter.ReportError("player: %v", err)
		}
	})
	return container, nil
}

// openClient is device's whatsmeow client, which reaches the player for its socket, before and after it logs in, and
// for its media. It is disconnected when the reporter's user is done, before the player closes.
func (s *Server) openClient(device *store.Device) *whatsmeow.Client {
	client := whatsmeow.NewClient(device, waLog.Noop)
	client.SetWebsocketHTTPClient(s.client)
	client.SetPreLoginHTTPClient(s.client)
	client.SetMediaHTTPClient(s.client)
	s.reporter.RegisterCleanup(client.Disconnect)
	return client
}

// signDeviceAccount is the identity a phone signs for the companion device whose identity key is device: the device's
// details, signed by the phone's identity key over the device's (whatsmeow's pair.go checks the signature). The
// device countersigns it once linked.
func signDeviceAccount(phone *keys.KeyPair, device []byte) (*waAdv.ADVSignedDeviceIdentity, error) {
	details, err := proto.Marshal(&waAdv.ADVDeviceIdentity{
		RawID: proto.Uint32(1), Timestamp: proto.Uint64(uint64(time.Now().Unix())), KeyIndex: proto.Uint32(1),
	})
	if err != nil {
		return nil, err
	}
	return &waAdv.ADVSignedDeviceIdentity{
		Details:             details,
		AccountSignatureKey: phone.Pub[:],
		AccountSignature:    signParts(phone, whatsmeow.AdvAccountSignaturePrefix, details, device),
	}, nil
}
