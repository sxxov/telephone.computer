package whatsapptest

import (
	"strings"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/shared/logtest"
)

// A new companion pairs with the fake's phone by code, as whatsmeow pairs with WhatsApp: it connects and is offered a
// pairing, asks for a code for the account's number, and the owner types it on the phone. whatsmeow checks the
// identity the phone signs, countersigns it, and logs in again as the account's device 1. A code typed wrong links
// nothing, and the fake reports nothing either way.
func TestACompanionPairsWithThePhoneByCode(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		typed  func(shown string) string
		linked bool
	}{
		"the code as shown links it": {typed: func(shown string) string { return shown }, linked: true},
		"a mistyped code links nothing": {typed: func(shown string) string {
			return strings.Map(func(r rune) rune { return r ^ 1 }, shown)
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				checked := &logtest.T{TB: t}
				server := New(checked)
				phone := server.Phone(user)
				client := server.Unlinked()
				seen := dispatched(client)
				if err := client.Connect(); err != nil {
					t.Fatal(err)
				}
				next[*events.QR](seen)
				code, err := client.PairPhone(t.Context(), "+"+user, true, whatsmeow.PairClientChrome, "Chrome (Mac OS)")
				if err != nil {
					t.Fatal(err)
				}
				if err := phone.EnterCode(test.typed(code)); err != nil {
					t.Fatal(err)
				}
				if test.linked {
					paired := next[*events.PairSuccess](seen)
					next[*events.Connected](seen)
					if want := types.NewADJID(user, 0, 1); paired.ID != want || *client.Store.ID != want ||
						!client.IsLoggedIn() {
						t.Errorf("paired as %v, stored as %v, logged in %t; want %v, logged in", paired.ID,
							client.Store.ID, client.IsLoggedIn(), want)
					}
				} else {
					synctest.Wait()
					if client.Store.ID != nil || client.IsLoggedIn() {
						t.Errorf("a mistyped code linked the companion as %v", client.Store.ID)
					}
				}
				if reported := checked.End(); len(reported) > 0 {
					t.Errorf("the fake reported %q", reported)
				}
			})
		})
	}
}
