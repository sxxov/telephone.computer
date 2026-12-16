package linking_test

import (
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/store/sqlstore"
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
	"telephone.computer/shared/harness/sink"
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
				// The checks read the core at rest: whatever the hour woke, a backfill batch among them, has finished or
				// waits again.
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

// A replay account's player lives as long as its core, and links no device it did not link itself. A second replay core
// over the same data directory starts a new player, which answers the first core's companion with the 401 WhatsApp
// gives a device its phone removed. Whatsmeow logs that companion out and deletes its device, so the person links again.
// The chats the first core listed stay listed, and nothing fails on the way.
func TestASecondReplayCoreLogsOutTheFirstCoresCompanion(t *testing.T) {
	t.Parallel()
	recording := recordings.ReadCase(t, "whatsapp", "pairing-history")
	synctest.Test(t, func(t *testing.T) {
		data := t.TempDir()
		countDevices := func() int {
			devices := sqlstore.NewWithWrappedDB(openNetworkFile(t, filepath.Join(data, "networks", "whatsapp.sqlite")), nil)
			linked, err := devices.GetAllDevices(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			return len(linked)
		}

		first, replayer, stopFirst := startReplayCore(t, recording, data)
		number := replayer.AnswerKeypad("number")
		app.LinkByCode(t, first.Services.Account, "Pairing code", strings.TrimPrefix(number, "+"),
			func(code string) error {
				if answer := replayer.AnswerKeypad("code " + code); answer != "ok" {
					t.Errorf("the keypad answered the code the screen showed with %q", answer)
				}
				return nil
			})
		// Long enough for the case's history to arrive.
		time.Sleep(time.Hour)
		// The checks read the core at rest: whatever the hour woke, a backfill batch among them, has finished or waits
		// again.
		synctest.Wait()
		listed := len(app.ReadInbox(t, first.Services.Inbox))
		if reported := stopFirst(); len(reported) > 0 {
			t.Errorf("the first core's player reported %q", reported)
		}
		if linked := countDevices(); listed == 0 || linked != 1 {
			t.Fatalf("the first core listed %d chats and left %d devices; want the case's chats and its companion",
				listed, linked)
		}

		second, _, stopSecond := startReplayCore(t, recording, data)
		// Long enough for the second core's reconnect and its logout.
		time.Sleep(time.Hour)
		synctest.Wait() // the checks read the core at rest, as above
		relisted := len(app.ReadInbox(t, second.Services.Inbox))
		if reported := stopSecond(); len(reported) > 0 {
			t.Errorf("the second core's player reported %q", reported)
		}
		if linked := countDevices(); linked != 0 {
			t.Errorf("after the second core the network file holds %d devices; want none", linked)
		}
		if relisted != listed {
			t.Errorf("the second core listed %d chats; want the first core's %d", relisted, listed)
		}
	})
}

// startReplayCore starts a replay core of recording over data, in the foreground, as a replay build's app does. Its
// stop closes the core, then the account's player, once, and returns what the player reported. The test's cleanup
// stops it too, so a test that fails partway leaves no core running.
func startReplayCore(t *testing.T, recording []byte, data string) (*core.Core, *account.Account, func() []string) {
	network := whatsapp.New()
	c := core.New(app.Host{}.Serve(), nil, network)
	checked := &sink.T{TB: t}
	replayer, err := account.Install(c, network, recording,
		player.Reporter{ReportError: checked.Errorf, RegisterCleanup: checked.Cleanup})
	if err != nil {
		t.Fatal(err)
	}
	stop := sync.OnceValue(func() []string {
		if err := c.Close(); err != nil {
			t.Error(err)
		}
		return checked.End()
	})
	t.Cleanup(func() { stop() })
	if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: data}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
		t.Fatal(err)
	}
	return c, replayer, stop
}
