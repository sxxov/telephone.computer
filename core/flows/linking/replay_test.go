package linking_test

import (
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay"
	"telephone.computer/core/replay/account"
	"telephone.computer/core/replay/player"
	"telephone.computer/shared/canon"
)

// recentDays is how long before the recording the case's newest chat is dated, at most.
const recentDays = 7

// A replay build's core links the replay account as a person does: the phone's keypad answers the number the person
// types into the link screen, and takes the code the screen shows. Once linked, the account's phone serves the
// pairing-history case, and Chats holds the case's recent chats, each named as WhatsApp names it, dated near now
// rather than in the scrubbed 2100. When the companion's socket closes partway through the case, as it does when iOS
// sends the app to the background or the network drops, the account serves the rest once the companion is back.
func TestTheReplayAccountLinksByItsKeypadAndItsChatsArrive(t *testing.T) {
	t.Parallel()
	recording := recordings.ReadCase(t, "whatsapp", "pairing-history")
	entries := phone.ReadRecordedCase(t, "pairing-history")
	_, chunk := phone.FindRecentHistory(t, entries)
	firstMessage := slices.IndexFunc(entries, func(entry replay.RecordingEntry) bool {
		_, ok := entry.Decoded.(*events.Message)
		return ok
	})
	for name, dropsAfter := range map[string]int{
		"on one socket": -1,
		"when the socket drops after a first line": entries[firstMessage].Seq,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				network := whatsapp.New()
				c := core.New(app.Host{}.Serve(), nil, network)
				replayer, err := account.Install(c, network, recording,
					player.Reporter{ReportError: t.Errorf, RegisterCleanup: t.Cleanup})
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := c.Close(); err != nil {
						t.Error(err)
					}
				})
				if _, err := c.Services.Lifecycle.Start(t.Context(),
					&corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
					t.Fatal(err)
				}
				if dropsAfter >= 0 {
					if err := replayer.SetOfflineAfterLine(dropsAfter); err != nil {
						t.Fatal(err)
					}
				}
				number := replayer.AnswerKeypad("number")
				app.LinkByCode(t, c.Services.Account, "Pairing code", strings.TrimPrefix(number, "+"),
					func(code string) error {
						if answer := replayer.AnswerKeypad("code " + code); answer != "ok" {
							t.Errorf("the keypad answered the code the screen showed with %q", answer)
						}
						return nil
					})
				if dropsAfter >= 0 {
					synctest.Wait()
					if err := replayer.SetOffline(false); err != nil {
						t.Fatal(err)
					}
				}
				// Long enough for the client's reconnect, the history download and the backfill queue's batches.
				time.Sleep(time.Hour)
				// The hour may end as a batch's timer fires: the queue's read finishes before the core closes its database,
				// or the read fails and the queue sleeps past the bubble.
				synctest.Wait()
				rows := app.ReadInbox(t, c.Services.Inbox)
				// WhatsApp lists a chat its history dates; the case's others are stubs with no time of their own.
				var dated []string
				for _, conv := range chunk.GetConversations() {
					if conv.GetConversationTimestamp() == 0 {
						continue
					}
					jid, err := types.ParseJID(conv.GetID())
					if err != nil {
						t.Fatal(err)
					}
					dated = append(dated, canon.FormatChatKey(network.Connector.GetName().NetworkID,
						strings.TrimPrefix(number, "+"), string(waid.MakePortalID(jid))))
				}
				var keys []string
				for _, row := range rows {
					keys = append(keys, row.GetKey())
				}
				slices.Sort(dated)
				slices.Sort(keys)
				if len(dated) == 0 || !slices.Equal(keys, dated) {
					t.Fatalf("Chats holds %q; want the case's dated recent chats, %q", keys, dated)
				}
				newest := slices.MaxFunc(rows, func(a, b *corev1.InboxRow) int {
					return a.GetLastActivityAt().AsTime().Compare(b.GetLastActivityAt().AsTime())
				}).GetLastActivityAt().AsTime()
				if age := time.Since(newest); age < 0 || age > recentDays*24*time.Hour {
					t.Errorf("the newest chat is dated %s; want within %d days before now, %s", newest, recentDays,
						time.Now())
				}
			})
		})
	}
}
