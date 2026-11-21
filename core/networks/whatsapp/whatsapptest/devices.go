package whatsapptest

import (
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

// Linked is a whatsmeow client of a companion device that user's phone linked: it logs in on connecting, and reaches
// the fake for its socket and its media. Its device is stored as pairing leaves it, in whatsmeow's own store on a
// SQLite file in the test's temporary folder. It is disconnected when the test ends, before the fake closes.
func (s *Server) Linked(user string) *whatsmeow.Client {
	s.t.Helper()
	container := s.container()
	device := container.NewDevice()
	s.saveLinkedDevice(device, types.NewADJID(user, types.WhatsAppDomain, 1), keys.NewKeyPair())
	return s.client(device)
}

// LinkedWithLID gives a Linked companion the account's LID at login and lets that account's phone (device 0) send to
// it. The phone keeps its Signal identity and sessions in whatsmeow's store on a file of its own, apart from the
// companion's, and its identity signs the companion's.
func (s *Server) LinkedWithLID(user, lid string) *whatsmeow.Client {
	s.t.Helper()
	phone := s.container().NewDevice()
	s.saveLinkedDevice(phone, types.NewJID(user, types.DefaultUserServer), phone.IdentityKey)
	device := s.container().NewDevice()
	jid := types.NewADJID(user, types.WhatsAppDomain, 1)
	s.saveLinkedDevice(device, jid, phone.IdentityKey)
	companionLID := types.NewJID(lid, types.HiddenUserServer)
	companionLID.Device = jid.Device
	companion, err := newLinkedCompanion(s.ctx, phone, device, companionLID)
	if err != nil {
		s.t.Fatalf("whatsapptest: %v", err)
	}
	s.mu.Lock()
	s.companions[jid] = companion
	s.mu.Unlock()
	return s.client(device)
}

func (s *Server) saveLinkedDevice(device *store.Device, jid types.JID, phone *keys.KeyPair) {
	s.t.Helper()
	device.ID = &jid
	account, err := accountSigned(phone, device.IdentityKey.Pub[:])
	if err == nil {
		account.DeviceSignature = sign(device.IdentityKey, whatsmeow.AdvDeviceSignaturePrefix, account.Details,
			device.IdentityKey.Pub[:], account.AccountSignatureKey)
		device.Account = account
		err = device.Save(s.ctx)
	}
	if err != nil {
		s.t.Fatalf("whatsapptest: %v", err)
	}
}

// Unlinked is a whatsmeow client of a new companion device, which no phone has linked yet: on connecting it asks to
// pair, and the fake offers it a pairing, which its Phone completes. It reaches the fake as Linked's does.
func (s *Server) Unlinked() *whatsmeow.Client {
	s.t.Helper()
	return s.client(s.container().NewDevice())
}

// container is whatsmeow's device store on a SQLite file of its own in the test's temporary folder, closed when the
// test ends.
func (s *Server) container() *sqlstore.Container {
	s.t.Helper()
	container, err := sqlstore.New(s.ctx, "sqlite3", "file:"+filepath.Join(s.t.TempDir(), "device.sqlite")+
		"?_foreign_keys=on", waLog.Noop)
	if err != nil {
		s.t.Fatalf("whatsapptest: %v", err)
	}
	s.t.Cleanup(func() {
		if err := container.Close(); err != nil {
			s.t.Errorf("whatsapptest: %v", err)
		}
	})
	return container
}

// client is device's whatsmeow client, which reaches the fake for its socket, before and after it logs in, and for
// its media. It is disconnected when the test ends, before the fake closes.
func (s *Server) client(device *store.Device) *whatsmeow.Client {
	client := whatsmeow.NewClient(device, waLog.Noop)
	client.SetWebsocketHTTPClient(s.http.Client())
	client.SetPreLoginHTTPClient(s.http.Client())
	client.SetMediaHTTPClient(s.http.Client())
	s.t.Cleanup(client.Disconnect)
	return client
}

// accountSigned is the identity a phone signs for the companion device whose identity key is device: the device's
// details, signed by the phone's identity key over the device's (whatsmeow's pair.go checks the signature). The
// device countersigns it once linked.
func accountSigned(phone *keys.KeyPair, device []byte) (*waAdv.ADVSignedDeviceIdentity, error) {
	details, err := proto.Marshal(&waAdv.ADVDeviceIdentity{
		RawID: proto.Uint32(1), Timestamp: proto.Uint64(uint64(time.Now().Unix())), KeyIndex: proto.Uint32(1),
	})
	if err != nil {
		return nil, err
	}
	return &waAdv.ADVSignedDeviceIdentity{
		Details:             details,
		AccountSignatureKey: phone.Pub[:],
		AccountSignature:    sign(phone, whatsmeow.AdvAccountSignaturePrefix, details, device),
	}, nil
}
