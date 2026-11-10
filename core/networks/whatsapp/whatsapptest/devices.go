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
	jid := types.NewADJID(user, 0, 1)
	device.ID = &jid
	account, err := accountSigned(keys.NewKeyPair(), device.IdentityKey.Pub[:])
	if err == nil {
		account.DeviceSignature = sign(device.IdentityKey, whatsmeow.AdvDeviceSignaturePrefix, account.Details,
			device.IdentityKey.Pub[:], account.AccountSignatureKey)
		device.Account = account
		err = container.PutDevice(s.ctx, device)
	}
	if err != nil {
		s.t.Fatalf("whatsapptest: %v", err)
	}
	return s.client(device)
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
