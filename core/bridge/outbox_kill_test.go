//go:build unix

package bridge

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/killer"
	"telephone.computer/shared/harness/sink"
)

// A send whose dispatch had begun when the process died is unknown once core.sqlite opens again: the network may have
// it or not. A send the network had answered keeps the answer. It runs on the real clock, as Killed does.
func TestASendTheProcessDiedDispatchingIsUnknownAtTheNextStart(t *testing.T) {
	t.Parallel()
	dir := killer.MakeParentDir(t)
	killer.Crash(t, dir, func(t testing.TB, dir string) {
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		sends := 0
		b, err := start(t.Context(), s, upstream, &world{send: func(*bridgev2.MatrixMessage) (
			*bridgev2.MatrixMessageResponse, error,
		) {
			if sends++; sends == 2 {
				// The second send is on its way to the network when the process dies.
				if err := killer.CrashNow(); err != nil {
					t.Error(err)
				}
			}
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: deriveEventTime(9)}}, nil
		}})
		if err != nil {
			t.Fatal(err)
		}
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 10, "bye"); err != nil {
			t.Fatal(err)
		}
		// The child exits with a test failure if the second hand-over never takes place.
		const secondHandoverTimeout = 5 * time.Second
		select {
		case <-t.Context().Done():
		case <-time.After(secondHandoverTimeout):
		}
		t.Error("the process survived its second send")
	})
	s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	got, err := (&bridged{store: s}).readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	want := []coredb.Message{expectReadRow("m1", 1, "hi"), expectSentRow("s1", 9, "hello"),
		changeRow(expectPendingRow(10, "bye"), func(m *coredb.Message) {
			m.Status = corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN
		})}
	if !reflect.DeepEqual(got.parts, want) {
		t.Errorf("parts %+v; want %+v", got.parts, want)
	}
}

// A send claimed behind another, whose hand-over had not begun when the process died, was never seen by the network:
// at the next start it waits for the network, its staged file kept through the sweep, rather than becoming unknown.
// Once its login connects it goes, once, and its file goes with it. The send being handed over when the process died
// is unknown, as before.
func TestASendTheProcessDiedBeforeHandingOverWaitsThenGoesOnce(t *testing.T) {
	t.Parallel()
	dir := killer.MakeParentDir(t)
	media := filepath.Join(dir, "sending")
	photos := makePhotoFeatures()
	killer.Crash(t, dir, func(t testing.TB, dir string) {
		media := filepath.Join(dir, "sending")
		if err := os.Mkdir(media, 0o700); err != nil {
			t.Fatal(err)
		}
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		claimed := make(chan struct{})
		b, err := start(t.Context(), s, upstream, &world{media: media, features: photos,
			send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				// The process dies in the first send's hand-over, once the photo behind it is claimed.
				<-claimed
				if err := killer.CrashNow(); err != nil {
					t.Error(err)
				}
				return nil, errors.New("the process survived its death")
			}})
		if err != nil {
			t.Fatal(err)
		}
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(media, "bye.jpg"), []byte(sink.Sentinel), 0o600); err != nil {
			t.Fatal(err)
		}
		rows, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(10),
			File: &OutboxFile{Kind: event.MsgImage, Staged: "bye.jpg", Name: "bye.jpg", Mime: "image/jpeg"}}); err != nil {
			t.Fatal(err)
		}
		close(claimed)
		const deathTimeout = 5 * time.Second
		select {
		case <-t.Context().Done():
		case <-time.After(deathTimeout):
		}
		t.Error("the process survived the first send's hand-over")
	})

	synctest.Test(t, func(t *testing.T) {
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		var went []string
		n := &world{media: media, features: photos}
		n.send = func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			went = append(went, msg.Content.Body)
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: deriveEventTime(10)}}, nil
		}
		b, err := start(t.Context(), s, upstream, n)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			b.bridge.Stop()
			if err := s.Close(); err != nil {
				t.Error(err)
			}
		})
		b.matrix.SweepStaged(t.Context())
		if left := listStagedFiles(t, media); len(left) != 1 {
			t.Errorf("the media directory holds %d files after the sweep; want the waiting photo's", len(left))
		}
		unknown, waiting, sent := corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN,
			corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK, corev1.MessageStatus_MESSAGE_STATUS_SENT
		if got := readSendStatuses(t, b); !slices.Equal(got, []corev1.MessageStatus{unknown, waiting}) {
			t.Errorf("restarted: the sends are %v; want unknown, then waiting", got)
		}

		connected := status.BridgeState{StateEvent: status.StateConnected}.Fill(b.login)
		if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &connected); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := readSendStatuses(t, b); !slices.Equal(got, []corev1.MessageStatus{unknown, sent}) {
			t.Errorf("connected: the sends are %v; want unknown, then sent", got)
		}
		if !slices.Equal(went, []string{"bye.jpg"}) {
			t.Errorf("the network took %q; want the photo once", went)
		}
		if left := listStagedFiles(t, media); len(left) != 0 {
			t.Errorf("the media directory holds %d files once the photo is sent; want none", len(left))
		}
	})
}

// A photo whose upload the process died in is unknown at the next start, and its staged file survives the sweep; a
// Retry then sends it once, under the event id it was first handed over under, and its file goes once it is sent. A
// second Retry of the sent photo is refused.
func TestAPhotoTheProcessDiedUploadingCanBeRetriedAfterTheRestart(t *testing.T) {
	t.Parallel()
	dir := killer.MakeParentDir(t)
	media := filepath.Join(dir, "sending")
	photos := makePhotoFeatures()
	killer.Crash(t, dir, func(t testing.TB, dir string) {
		media := filepath.Join(dir, "sending")
		if err := os.Mkdir(media, 0o700); err != nil {
			t.Fatal(err)
		}
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		b, err := start(t.Context(), s, upstream, &world{media: media, features: photos,
			send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				// The process dies as the photo uploads.
				if err := killer.CrashNow(); err != nil {
					t.Error(err)
				}
				return nil, errors.New("the process survived its death")
			}})
		if err != nil {
			t.Fatal(err)
		}
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(media, "photo.jpg"), []byte(sink.Sentinel), 0o600); err != nil {
			t.Fatal(err)
		}
		rows, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9),
			File: &OutboxFile{Kind: event.MsgImage, Staged: "photo.jpg", Name: "photo.jpg", Mime: "image/jpeg"}}); err != nil {
			t.Fatal(err)
		}
		const deathTimeout = 5 * time.Second
		select {
		case <-t.Context().Done():
		case <-time.After(deathTimeout):
		}
		t.Error("the process survived the photo's upload")
	})

	synctest.Test(t, func(t *testing.T) {
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		var went []id.EventID
		n := &world{media: media, features: photos}
		n.send = func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			went = append(went, msg.Event.ID)
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: deriveEventTime(9)}}, nil
		}
		b, err := start(t.Context(), s, upstream, n)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			b.bridge.Stop()
			if err := s.Close(); err != nil {
				t.Error(err)
			}
		})
		b.matrix.SweepStaged(t.Context())
		if left := listStagedFiles(t, media); len(left) != 1 {
			t.Errorf("the media directory holds %d files after the sweep; want the interrupted photo's", len(left))
		}
		rows, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		var parts []coredb.Message
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			parts, err = q.ListChatParts(t.Context(), rows.chat.ID)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		photo := parts[len(parts)-1]
		if photo.Status != corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN {
			t.Fatalf("restarted: the photo is %s; want unknown", photo.Status)
		}

		if err := b.matrix.RetryViaOutbox(t.Context(), photo.Rowid); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		sent := []corev1.MessageStatus{corev1.MessageStatus_MESSAGE_STATUS_SENT}
		if got := readSendStatuses(t, b); !slices.Equal(got, sent) {
			t.Errorf("retried: the sends are %v; want the photo sent", got)
		}
		if !slices.Equal(went, []id.EventID{id.EventID(photo.CommandID.String)}) {
			t.Errorf("the network took %d sends; want the photo once, under its first event id", len(went))
		}
		if left := listStagedFiles(t, media); len(left) != 0 {
			t.Errorf("the media directory holds %d files once the photo is sent; want none", len(left))
		}
		if err := b.matrix.RetryViaOutbox(t.Context(), photo.Rowid); !errors.Is(err, ErrRetryRefused) {
			t.Errorf("a Retry of the sent photo answered %v; want %v", err, ErrRetryRefused)
		}
	})
}

// readSendStatuses returns the statuses of the sends from this device in dm, in order.
func readSendStatuses(t *testing.T, b *bridged) []corev1.MessageStatus {
	rows, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	var statuses []corev1.MessageStatus
	for _, part := range rows.parts {
		if part.FromMe {
			statuses = append(statuses, part.Status)
		}
	}
	return statuses
}
