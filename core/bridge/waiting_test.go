package bridge

import (
	"fmt"
	"path/filepath"
	"reflect"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/templates"
)

// expectWaitingRow returns the row of a send from this device, at the user's nth time, that waits for its login to
// connect, in a chat as expectPendingRow's.
func expectWaitingRow(n int, body string) coredb.Message {
	return changeRow(expectPendingRow(n, body), func(m *coredb.Message) {
		m.Status = corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
	})
}

// A send the user makes while their login is not logged in reaches no network, as bridgev2 hands it to no client: it
// waits for the network, and a later send to its chat waits behind it. A restart in between leaves them waiting, since
// neither was dispatched. Once the login connects they go, in the order the user sent them, and end as the network
// answered.
func TestASendWaitsForItsLoginToConnectThenGoes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		// went are the bodies of the sends that reached the network, in turn.
		var went []string
		open := func() (*store.Store, *bridged, *world) {
			s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
			if err != nil {
				t.Fatal(err)
			}
			upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
			if err != nil {
				t.Fatal(err)
			}
			n := &world{}
			n.send = func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				went = append(went, msg.Content.Body)
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{
					ID: networkid.MessageID(fmt.Sprintf("s%d", len(went))), SenderID: me.Sender, Timestamp: deriveEventTime(9),
				}}, nil
			}
			b, err := start(t.Context(), s, upstream, n)
			if err != nil {
				t.Fatal(err)
			}
			return s, b, n
		}
		s, b, n := open()
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		n.offline.Store(true)
		for i, body := range []string{"hello", "bye"} {
			if err := b.sendFromApp(t.Context(), dm, 9+i, body); err != nil {
				t.Fatal(err)
			}
		}
		synctest.Wait()
		waits := []coredb.Message{expectReceivedRow("m1", 1, "hi"), expectWaitingRow(9, "hello"), expectWaitingRow(10, "bye")}
		got, err := b.readChatRows(t.Context(), dm)
		if err != nil || !reflect.DeepEqual(got.parts, waits) || len(went) != 0 {
			t.Errorf("offline: parts %+v, %v and the network had %q; want %+v and nothing", got.parts, err, went, waits)
		}
		b.bridge.Stop()
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}

		s, b, _ = open()
		t.Cleanup(func() {
			b.bridge.Stop()
			if err := s.Close(); err != nil {
				t.Error(err)
			}
		})
		if got, err = b.readChatRows(t.Context(), dm); err != nil || !reflect.DeepEqual(got.parts, waits) {
			t.Errorf("restarted: parts %+v, %v; want %+v", got.parts, err, waits)
		}
		connected := status.BridgeState{StateEvent: status.StateConnected}.Fill(b.login)
		if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &connected); err != nil {
			t.Fatal(err)
		}
		// The second goes in its turn at the door, sendGap after the first.
		time.Sleep(sendGap)
		synctest.Wait()
		if got, err = b.readChatRows(t.Context(), dm); err != nil {
			t.Fatal(err)
		}
		want := []coredb.Message{expectReceivedRow("m1", 1, "hi"), expectSentRow("s1", 9, "hello"),
			expectSentRow("s2", 10, "bye")}
		if !reflect.DeepEqual(got.parts, want) || !reflect.DeepEqual(went, []string{"hello", "bye"}) {
			t.Errorf("connected: parts %+v and the network had %q; want %+v and hello, bye", got.parts, went, want)
		}
	})
}

// A send the user makes while their login is signed out, which no connection ends, fails as bridgev2 answered,
// rather than waiting for a connection: the user signs in again before any send goes.
func TestASendOfASignedOutLoginFailsRatherThanWaits(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		n := &world{}
		b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		signedOut := status.BridgeState{StateEvent: status.StateBadCredentials}.Fill(b.login)
		if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &signedOut); err != nil {
			t.Fatal(err)
		}
		n.offline.Store(true)
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		got, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		if last := got.parts[len(got.parts)-1]; last.Status != corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE {
			t.Errorf("the send is %s; want failed for now", last.Status)
		}
	})
}
