package player_test

import (
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/core/harness/phone"
	"telephone.computer/shared/harness/sink"
)

// A companion that logs out is told it is removed and leaves the account's Linked devices, as whatsmeow's Logout asks
// WhatsApp: the request answers, and the player lists the companion no more. It reports nothing.
func TestACompanionThatLogsOutLeavesTheLinkedDevices(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		server := phone.New(checked)
		client := server.LinkDeviceWithLID(user, types.JID{User: user + "0", Device: 1, Server: types.HiddenUserServer})
		seen := watchDispatched(client)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		awaitNext[*events.Connected](seen)
		companion := *client.Store.ID
		if listed := server.ListCompanions(); len(listed) != 1 || listed[0] != companion {
			t.Fatalf("the player lists %v before the logout; want %v", listed, companion)
		}
		if err := client.Logout(t.Context()); err != nil {
			t.Fatalf("the logout failed: %v", err)
		}
		if listed := server.ListCompanions(); len(listed) != 0 {
			t.Errorf("the player lists %v after the logout; want none", listed)
		}
		if reported := checked.End(); len(reported) > 0 {
			t.Errorf("the player reported %q", reported)
		}
	})
}

// A companion whose account is banned temporarily loses its socket, and its next login is refused as a temporary ban that
// says how long it lasts, while the account keeps it among its Linked devices. It reports nothing.
func TestAPausedCompanionIsRefusedItsLoginAsATemporaryBan(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		server := phone.New(checked)
		client := server.LinkDeviceWithLID(user, types.JID{User: user + "0", Device: 1, Server: types.HiddenUserServer})
		client.EnableAutoReconnect = false
		seen := watchDispatched(client)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		awaitNext[*events.Connected](seen)
		companion := *client.Store.ID
		if err := server.PauseCompanion(companion, 24*time.Hour); err != nil {
			t.Fatal(err)
		}
		awaitNext[*events.Disconnected](seen)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		if ban := awaitNext[*events.TemporaryBan](seen); ban.Expire != 24*time.Hour {
			t.Errorf("the ban lasts %v; want a day", ban.Expire)
		}
		if listed := server.ListCompanions(); len(listed) != 1 || listed[0] != companion {
			t.Errorf("the player lists %v during the ban; want %v", listed, companion)
		}
		if reported := checked.End(); len(reported) > 0 {
			t.Errorf("the player reported %q", reported)
		}
	})
}
