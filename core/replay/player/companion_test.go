package player

import (
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/shared/harness/sink"
)

// A companion that logs out is told it is removed and leaves the account's Linked devices, as whatsmeow's Logout asks
// WhatsApp: the request answers, and the player lists the companion no more. It reports nothing.
func TestACompanionThatLogsOutLeavesTheLinkedDevices(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		server := startPlayer(t, checked)
		client, err := server.LinkDeviceWithLID(user, types.JID{User: user + "0", Device: 1, Server: types.HiddenUserServer})
		if err != nil {
			t.Fatal(err)
		}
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
