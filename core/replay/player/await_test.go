package player_test

import (
	"errors"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/core/harness/phone"
	"telephone.computer/core/replay/player"
)

// A message served on a socket that closes before its receipt may never have been read: the wait for the receipt
// ends with ErrLoginClosed, so a replay serves it again on the companion's next login, which AwaitCompanion returns.
//
// A login is the player's once <success> goes out, but the client's only once it has handled it, saving the LID it
// brings, and dispatched Connected. Each socket here drops only after that: whatsmeow's handler queue leaves a
// handler running when the socket closes under it, and nothing joins it, so its store write would outlive the test.
func TestAReceiptAwaitedOnAClosedSocketEndsAndTheNextLoginIsAwaited(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		client := server.LinkDeviceWithLID(user, types.NewADJID(user+"0", types.LIDDomain, 1))
		seen := phone.WatchDispatched(client)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		companion := client.Store.GetJID()
		login, err := server.AwaitCompanion(t.Context(), companion)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := seen.Take(&events.Connected{}); err != nil {
			t.Fatal(err)
		}
		server.SetOffline(true)
		if err := server.AwaitReceipt(t.Context(), login, "3EB0000000000001"); !errors.Is(err, player.ErrLoginClosed) {
			t.Errorf("the wait for a receipt on a closed socket ended with %v; want %v", err, player.ErrLoginClosed)
		}
		server.SetOffline(false)
		next, err := server.AwaitCompanion(t.Context(), companion)
		if err != nil {
			t.Fatal(err)
		}
		if next == login {
			t.Error("AwaitCompanion returned the closed socket's login; want the companion's next")
		}
		if _, err := seen.Take(&events.Connected{}); err != nil {
			t.Fatal(err)
		}
		client.Disconnect()
	})
}
