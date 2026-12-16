// Package phone is what a test needs of WhatsApp's side beyond the player (core/replay/player), which plays WhatsApp's
// servers: a player made for the test, whose setup fails the test rather than returning an error (New); a recorded
// case's lines, read from its fixture file (ReadRecordedCase), and its recent history (FindRecentHistory); and what a
// whatsmeow client dispatches, taken a line at a time inside a synctest bubble (Dispatched).
package phone

import (
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"

	"telephone.computer/core/replay/player"
)

// Server is a player of WhatsApp's servers made for one test.
type Server struct {
	*player.Server
	t testing.TB
}

// New starts a player for t, on its own network, with each device's store in t's temporary folder. A client that breaks
// the protocol fails t, and the player closes, with every socket open to it, when t ends.
func New(t testing.TB) *Server {
	t.Helper()
	server, err := player.New(player.Reporter{ReportError: t.Errorf, RegisterCleanup: t.Cleanup}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return &Server{Server: server, t: t}
}

// AddPhone is player.Server's AddPhone, failing the test if the phone's store does not save.
func (s *Server) AddPhone(user string) *player.Phone {
	s.t.Helper()
	return s.requirePhone(s.Server.AddPhone(user))
}

// AddPhoneWithLID is player.Server's AddPhoneWithLID, failing the test if the phone's store does not save.
func (s *Server) AddPhoneWithLID(user string, lid types.JID) *player.Phone {
	s.t.Helper()
	return s.requirePhone(s.Server.AddPhoneWithLID(user, lid))
}

// LinkDevice is player.Server's LinkDevice, failing the test if a store does not save.
func (s *Server) LinkDevice(user string) *whatsmeow.Client {
	s.t.Helper()
	return s.requireClient(s.Server.LinkDevice(user))
}

// LinkDeviceWithLID is player.Server's LinkDeviceWithLID, failing the test if a store does not save.
func (s *Server) LinkDeviceWithLID(user string, lid types.JID) *whatsmeow.Client {
	s.t.Helper()
	return s.requireClient(s.Server.LinkDeviceWithLID(user, lid))
}

// OpenUnlinkedDevice is player.Server's OpenUnlinkedDevice, failing the test if its store does not open.
func (s *Server) OpenUnlinkedDevice() *whatsmeow.Client {
	s.t.Helper()
	return s.requireClient(s.Server.OpenUnlinkedDevice())
}

func (s *Server) requirePhone(phone *player.Phone, err error) *player.Phone {
	s.t.Helper()
	if err != nil {
		s.t.Fatal(err)
	}
	return phone
}

func (s *Server) requireClient(client *whatsmeow.Client, err error) *whatsmeow.Client {
	s.t.Helper()
	if err != nil {
		s.t.Fatal(err)
	}
	return client
}
