package player

import (
	"fmt"
	"strings"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/shared/harness/sink"
)

const otherUser = "15550000002"

func TestThePlayerRefusesPairingWithoutAHandset(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		server := startPlayer(t, checked)
		client, err := server.OpenUnlinkedDevice()
		if err != nil {
			t.Fatal(err)
		}
		if err := client.Connect(); err != nil {
			t.Error(err)
		}
		synctest.Wait()
		if reported := checked.End(); len(reported) != 1 ||
			!strings.Contains(reported[0], "the player has no phone to pair it") {
			t.Errorf("the player reported %q; want a refusal because it has no phone", reported)
		}
	})
}

// A player that neither saved nor linked a device answers its login as WhatsApp answers a device it removed: a login
// failure, reason 401, which whatsmeow reads as logged out. A relaunched replay's player knows no companion the last
// process linked, and the relaunch fails loudly rather than connecting a companion it never serves.
func TestAPlayerAnswersALoginFromADeviceItNeverLinkedAsLoggedOut(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the player reported %q", reported)
			}
		}()
		server := startPlayer(t, checked)
		if _, err := server.AddPhone(user); err != nil {
			t.Fatal(err)
		}
		client, err := server.OpenUnlinkedDevice()
		if err != nil {
			t.Fatal(err)
		}
		linked := types.NewADJID(user, types.WhatsAppDomain, 1)
		client.Store.ID = &linked
		seen := watchDispatched(client)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		var dispatched []string
		for len(seen) > 0 {
			switch event := (<-seen).(type) {
			case *events.LoggedOut:
				if event.Reason != events.ConnectFailureLoggedOut || !event.OnConnect {
					t.Errorf("the client logged out on connecting %t, for %s; want on connecting, for %s", event.OnConnect,
						event.Reason, events.ConnectFailureLoggedOut)
				}
				return
			default:
				dispatched = append(dispatched, fmt.Sprintf("%T", event))
			}
		}
		t.Errorf("the client dispatched %q; want a LoggedOut", dispatched)
	})
}

// A new companion pairs with the player's phone by code, as whatsmeow pairs with WhatsApp: it connects and is offered a
// pairing, asks for a code for the account's number, and the owner types it on the phone. whatsmeow checks the
// identity the phone signs, countersigns it, and logs in again as the account's device 1, then uploads its first
// batch of prekeys, as a new device does, since the server holds none of its prekeys yet. A code typed wrong links
// nothing, and the player reports nothing either way.
func TestACompanionPairsWithThePhoneByCode(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		accounts []string
		mistype  bool
	}{
		"the code as shown links it":    {accounts: []string{user}},
		"a mistyped code links nothing": {accounts: []string{user}, mistype: true},
		"two accounts":                  {accounts: []string{user, otherUser}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				checked := &sink.T{TB: t}
				defer func() {
					if reported := checked.End(); len(reported) > 0 {
						t.Errorf("the player reported %q", reported)
					}
				}()
				server := startPlayer(t, checked)
				links := make([]struct {
					handset *Phone
					client  *whatsmeow.Client
					seen    <-chan any
					code    string
				}, len(test.accounts))
				for i, number := range test.accounts {
					handset, err := server.AddPhone(number)
					if err != nil {
						t.Fatal(err)
					}
					links[i].handset = handset
				}
				for i, number := range test.accounts {
					link := &links[i]
					client, err := server.OpenUnlinkedDevice()
					if err != nil {
						t.Fatal(err)
					}
					link.client = client
					link.seen = watchDispatched(link.client)
					if err := link.client.Connect(); err != nil {
						t.Fatal(err)
					}
					awaitNext[*events.QR](link.seen)
					code, err := link.client.PairPhone(t.Context(), "+"+number, true, whatsmeow.PairClientChrome, "Chrome (Mac OS)")
					if err != nil {
						t.Fatal(err)
					}
					if test.mistype {
						code = strings.Map(func(r rune) rune { return r ^ 1 }, code)
					}
					link.code = code
				}
				for _, link := range links {
					if err := link.handset.EnterPairingCode(link.code); err != nil {
						t.Fatal(err)
					}
				}
				for i, link := range links {
					client := link.client
					if test.mistype {
						synctest.Wait()
						if client.Store.ID != nil || client.IsLoggedIn() {
							t.Errorf("a mistyped code linked the companion as %v", client.Store.ID)
						}
						continue
					}
					paired := awaitPairSuccess(link.seen)
					if want := types.NewADJID(test.accounts[i], 0, 1); paired.ID != want || client.Store.ID == nil ||
						*client.Store.ID != want || !client.IsLoggedIn() {
						t.Errorf("paired as %v, stored as %v, logged in %t; want %v, logged in", paired.ID,
							client.Store.ID, client.IsLoggedIn(), want)
					}
					// whatsmeow uploads a first batch, larger than any top-up, only when the server holds none.
					uploaded, err := client.Store.PreKeys.UploadedPreKeyCount(t.Context())
					if err != nil || uploaded <= whatsmeow.WantedPreKeyCount {
						t.Errorf("the new companion uploaded %d prekeys, %v; want a first batch, over %d", uploaded,
							err, whatsmeow.WantedPreKeyCount)
					}
				}
			})
		})
	}
}

// A new companion pairs with the player's phone by QR code, as whatsmeow pairs with WhatsApp: it connects and is
// offered a pairing, shows its codes, and the owner scans one. A rotation the server sends first has the companion pair
// under a new secret, which its codes then hold, so a code scanned before the rotation links nothing; nor does a code
// the player did not offer. The player reports nothing either way.
func TestACompanionPairsWithThePhoneByQRCode(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		rotate         bool
		scanned        func(shown, rotated string) string
		linked         bool
		anotherAccount bool
	}{
		"the code as shown links it": {
			scanned: func(shown, _ string) string { return shown }, linked: true},
		"the rotated code links it": {
			rotate: true, scanned: func(_, rotated string) string { return rotated }, linked: true},
		"the rotated code links with two handsets": {
			rotate: true, scanned: func(_, rotated string) string { return rotated }, linked: true, anotherAccount: true},
		"a code from before the rotation links nothing": {
			rotate: true, scanned: func(shown, _ string) string { return shown }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				checked := &sink.T{TB: t}
				defer func() {
					if reported := checked.End(); len(reported) > 0 {
						t.Errorf("the player reported %q", reported)
					}
				}()
				server := startPlayer(t, checked)
				phone, err := server.AddPhone(user)
				if err != nil {
					t.Fatal(err)
				}
				if test.anotherAccount {
					if _, err := server.AddPhone(otherUser); err != nil {
						t.Fatal(err)
					}
				}
				client, err := server.OpenUnlinkedDevice()
				if err != nil {
					t.Fatal(err)
				}
				seen := watchDispatched(client)
				if err := client.Connect(); err != nil {
					t.Fatal(err)
				}
				shown := awaitNext[*events.QR](seen).Codes[0]
				rotated := shown
				if test.rotate {
					if err := phone.RotatePairingQR(); err != nil {
						t.Fatal(err)
					}
					rotation := awaitNext[*events.RotateADVSecret](seen)
					rotated = strings.Replace(shown, rotation.OldSecret, rotation.NewSecret, 1)
				}
				if err := phone.ScanPairingQR(test.scanned(shown, rotated)); err != nil {
					t.Fatal(err)
				}
				if test.linked {
					paired := awaitPairSuccess(seen)
					if want := types.NewADJID(user, 0, 1); paired.ID != want || !client.IsLoggedIn() {
						t.Errorf("paired as %v, logged in %t; want %v, logged in", paired.ID, client.IsLoggedIn(), want)
					}
				} else {
					synctest.Wait()
					if client.Store.ID != nil || client.IsLoggedIn() {
						t.Errorf("a stale code linked the companion as %v", client.Store.ID)
					}
				}
			})
		})
	}
}

// awaitPairSuccess waits for a companion to pair and to log in again as the device it now is, and returns its pairing.
// whatsmeow dispatches PairSuccess from the goroutine that countersigns the identity while the 515 reconnect that
// ends in Connected runs, so the two come in either order.
func awaitPairSuccess(seen <-chan any) *events.PairSuccess {
	var paired *events.PairSuccess
	for connected := false; paired == nil || !connected; {
		switch event := (<-seen).(type) {
		case *events.PairSuccess:
			paired = event
		case *events.Connected:
			connected = true
		}
	}
	return paired
}
