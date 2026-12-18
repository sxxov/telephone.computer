package linking_test

import (
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/canon"
)

// An account WhatsApp signed out, as a ban or a checkpoint does, links again under its own key with its chats kept, and
// the person types only WhatsApp's code: the core gives the connector the old account, which submits the number
// itself, and what the phone sends next lands in the chat the account kept. Whatsmeow deletes the old device's keys
// as it is signed out, and the relink leaves none of their bytes in the network file or its WAL. The same holds when
// the core restarted between the sign-out and the relink, as it does once the person opens the app again.
func TestASignedOutAccountRelinksInPlaceWithItsChats(t *testing.T) {
	t.Parallel()
	for name, restart := range map[string]bool{"at once": false, "after a restart": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				handset := server.AddPhoneWithLID(user, types.JID{User: self.User, Device: 1, Server: types.HiddenUserServer})
				data := t.TempDir()
				c := launch.StartCore(t, whatsapp.New(), server, data)
				defer func() {
					synctest.Wait()
					if err := c.Close(); err != nil {
						t.Error(err)
					}
				}()
				done := app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
				account := done.GetKind().GetComplete().GetAccountKey()
				synctest.Wait()
				kept := makePhoneMessage("kept", "a kept message", "")
				if err := server.ServePhoneMessage(handset.FindCompanion(), kept); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				before := app.ReadInbox(t, c.Services.Inbox)
				if len(before) != 1 || before[0].GetAccountKey() != account {
					t.Fatalf("the inbox holds %d chats before the sign-out; want the account's one", len(before))
				}

				path := filepath.Join(data, "networks", "whatsapp.sqlite")
				devices := sqlstore.NewWithWrappedDB(openNetworkFile(t, path), nil)
				device, err := devices.GetDevice(t.Context(), handset.FindCompanion())
				if err != nil || device == nil {
					t.Fatalf("the account has no device before the sign-out: %v", err)
				}
				identity := device.IdentityKey.Priv[:]
				if err := server.SignOutCompanion(handset.FindCompanion()); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				if device, err := devices.GetDevice(t.Context(), handset.FindCompanion()); err != nil || device != nil {
					t.Fatalf("the signed-out device keeps its row: %t (%v)", device != nil, err)
				}
				if !holdsBytes(t, path, identity) {
					t.Fatal("the network file and its WAL hold none of the old identity key after the sign-out")
				}
				if restart {
					if err := c.Close(); err != nil {
						t.Fatal(err)
					}
					c = launch.StartCore(t, whatsapp.New(), server, data)
					if _, err := c.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
						t.Fatal(err)
					}
					synctest.Wait() // the signed-out account reports itself so again
				}

				again := app.LinkAgainByCode(t, c.Services.Account, "Pairing code", account, handset.EnterPairingCode)
				if relinked := again.GetKind().GetComplete().GetAccountKey(); relinked != account {
					t.Errorf("the relink completed as %q; want %q", relinked, account)
				}
				synctest.Wait()
				// The relinked account writes into the chat it kept, rather than a new one beside it.
				next := makePhoneMessage("new", "a new message", "")
				if err := server.ServePhoneMessage(handset.FindCompanion(), next); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				after := app.ReadInbox(t, c.Services.Inbox)
				if len(after) != 1 || after[0].GetKey() != before[0].GetKey() || after[0].GetAccountKey() != account {
					t.Errorf("the inbox holds %d chats after the relink; want the account's one, kept", len(after))
				}
				if timeline := app.ReadTimeline(t, c.Services.Chat, before[0].GetKey()); len(timeline) != 2 {
					t.Errorf("the kept chat shows %d messages after the relink; want its old one and the new one",
						len(timeline))
				}
				if listed := server.ListCompanions(); len(listed) != 1 {
					t.Errorf("the phone lists %v after the relink; want the core's new device", listed)
				}
				if holdsBytes(t, path, identity) {
					t.Error("the network file or its WAL holds the old identity key after the relink")
				}
			})
		})
	}
}

// A relink the core refuses before the connector starts its login ends on the refusal, and the core lives on: an
// account that was never on this phone, one still linked and one WhatsApp has banned temporarily each show the words that
// say why, and the core then links and closes as it would have. The connector made its login but never started it,
// and ending that login reaches into nothing only its start makes.
func TestARelinkTheCoreRefusesEndsOnTheRefusalAndTheCoreLivesOn(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		link  bool // the account linked before the relink
		pause bool // WhatsApp banned the linked account temporarily before the relink
		want  string
	}{
		"an account never on this phone": {want: "This account is no longer on this phone. Link it as a new account."},
		"a linked account":               {link: true, want: "This account is still linked, so there is nothing to link again."},
		"a paused account": {link: true, pause: true,
			want: "The network has paused this account for now. It comes back on its own."},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				handset := server.AddPhone(user)
				network := whatsapp.New()
				c := launch.StartCore(t, network, server, t.TempDir())
				defer func() {
					synctest.Wait()
					if err := c.Close(); err != nil {
						t.Error(err)
					}
				}()
				account := canon.FormatAccountKey(network.Connector.GetName().NetworkID, user)
				if test.link {
					app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
					synctest.Wait()
				}
				if test.pause {
					if err := server.PauseCompanion(handset.FindCompanion(), 24*time.Hour); err != nil {
						t.Fatal(err)
					}
					synctest.Wait() // the account reconnects into the ban, and reports itself paused
				}
				if got := app.LinkAgainUntilRefused(t, c.Services.Account, "Pairing code", account); got != test.want {
					t.Errorf("the relink was refused with %q; want %q", got, test.want)
				}
				synctest.Wait()
				if !test.link {
					app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
				}
			})
		})
	}
}
