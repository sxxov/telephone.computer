package bridge

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
)

const portalEventHandlingTick = 30 * time.Second

var portalHandlerBackgroundAfter = time.Duration(bridgev2.EventHandlingTimeoutTicks) * portalEventHandlingTick

func TestASendWhoseRPCContextEndsStillReachesTheNetwork(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		held := make(chan struct{})
		var sent []string
		b := startCounting(t, &world{}, &sent)
		n := b.login.Client.(client).n
		send := n.send
		n.send = func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			if msg.Content.Body == sink.Sentinel {
				<-held
			}
			return send(msg)
		}
		if err := b.sendFromApp(t.Context(), dm, 9, sink.Sentinel); err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithCancel(t.Context())
		if err := b.sendFromApp(ctx, dm, 10, sink.Sentinel+" second"); err != nil {
			cancel()
			t.Fatal(err)
		}
		cancel()
		close(held)
		synctest.Wait()
		rows, err := b.readChatRows(t.Context(), dm)
		if err != nil || len(rows.parts) != 3 || rows.parts[2].Status != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Fatalf("the send after its RPC ended did not settle as sent (%v)", err)
		}
	})
}

func TestStoppingAnOutboxSettlesItsBackgroundedSendAndParksTheRest(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const second = sink.Sentinel + " second"
		var b *bridged
		var started id.EventID
		var room id.RoomID
		media := t.TempDir()
		n := &world{
			media: media,
			features: event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
				MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported},
			}}},
			send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				if msg.Content.Body == second {
					t.Error("the second send reached the network before the first was settled")
					return nil, errors.ErrUnsupported
				}
				started = msg.Event.ID
				room = msg.Event.RoomID
				<-b.bridge.BackgroundCtx.Done()
				return nil, context.Canceled
			},
		}
		var err error
		b, err = start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
		if err != nil {
			t.Fatal(err)
		}
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel))); err != nil {
			b.bridge.Stop()
			t.Fatal(err)
		}
		rows, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			b.bridge.Stop()
			t.Fatal(err)
		}
		name, fits, err := b.matrix.WriteStaged(strings.NewReader(sink.Sentinel))
		if err != nil || !fits {
			b.bridge.Stop()
			t.Fatalf("could not stage the photo: %v", err)
		}
		photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
		if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID,
			OutboxText{At: deriveEventTime(9), File: photo}); err != nil {
			b.bridge.Stop()
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 10, second); err != nil {
			b.bridge.Stop()
			t.Fatal(err)
		}
		time.Sleep(portalHandlerBackgroundAfter)
		synctest.Wait()
		if started == "" {
			t.Error("the first send never reached the network")
		}
		b.bridge.Stop()
		b.matrix.SendMessageStatus(t.Context(), &bridgev2.MessageStatus{Status: event.MessageStatusSuccess},
			&bridgev2.MessageStatusEventInfo{SourceEventID: started,
				NewEventID: b.matrix.GenerateDeterministicEventID(room, dm, "late", "")})
		rows, err = b.readChatRows(t.Context(), dm)
		if err != nil || len(rows.parts) != 3 {
			t.Fatalf("could not read both claimed sends: %v", err)
		}
		if rows.parts[1].Status != corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN ||
			rows.parts[2].Status != corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK {
			t.Errorf("after stop, send statuses are %s and %s; want unknown and waiting",
				rows.parts[1].Status, rows.parts[2].Status)
		}
		if err := b.store.Read(t.Context(), func(q *coredb.Queries) error {
			staged, err := q.ListChatStagedSends(t.Context(), rows.chat.ID)
			if len(staged) != 0 {
				t.Error("the interrupted attachment is still claimed")
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
		if left := listStagedFiles(t, media); len(left) != 0 {
			t.Errorf("the outbox has %d staged files after stopping; want none", len(left))
		}
	})
}

func TestATombstonedChatsInterruptedSendLosesItsStagedFile(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		media := t.TempDir()
		upload := make(chan struct{})
		defer close(upload)
		var room id.RoomID
		b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{
			media: media,
			features: event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
				MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported},
			}}},
			send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				room = msg.Event.RoomID
				<-upload
				return nil, context.Canceled
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel))); err != nil {
			t.Fatal(err)
		}
		rows, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		name, fits, err := b.matrix.WriteStaged(strings.NewReader(sink.Sentinel))
		if err != nil || !fits {
			t.Fatalf("could not stage the photo: %v", err)
		}
		photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
		if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID,
			OutboxText{At: deriveEventTime(9), File: photo}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if room == "" {
			t.Fatal("the photo send never reached the network")
		}
		time.Sleep(portalHandlerBackgroundAfter)
		if _, err := b.bridge.Bot.SendState(t.Context(), room, event.StateTombstone, "", &event.Content{
			Parsed: &event.TombstoneEventContent{ReplacementRoom: formatChatRoomID(rows.chat.ID + 1)},
		}, time.Now()); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		rows, err = b.readChatRows(t.Context(), dm)
		if err != nil || len(rows.parts) != 2 || rows.parts[1].Status != corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN {
			t.Fatalf("the interrupted photo did not settle as unknown (%v)", err)
		}
		if left := listStagedFiles(t, media); len(left) != 0 {
			t.Errorf("the outbox has %d staged files after the tombstone; want none", len(left))
		}
	})
}

func TestASendWhoseStatusWriteFailsDoesNotHoldUpItsChat(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "core.sqlite")
		s, err := store.Open(t.Context(), path)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := s.Close(); err != nil {
				t.Error(err)
			}
		})
		trigger, err := sql.Open("sqlite3", path)
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := trigger.Close(); err != nil {
				t.Error(err)
			}
		}()
		if _, err := trigger.ExecContext(t.Context(), `CREATE TRIGGER refuse BEFORE UPDATE OF source_id ON message
			WHEN new.source_id = 's1' BEGIN SELECT RAISE(ABORT, 'refused'); END`); err != nil {
			t.Fatal(err)
		}
		var took []string
		n := &world{send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			took = append(took, msg.Content.Body)
			messageID := chooseSendID(msg.Content.Body)
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: messageID, SenderID: me.Sender}}, nil
		}}
		b, err := start(t.Context(), s, network.Database.Open(t), n)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel))); err != nil {
			t.Fatal(err)
		}
		for i, body := range []string{sink.Sentinel, sink.Sentinel + " second"} {
			if err := b.sendFromApp(t.Context(), dm, i+9, body); err != nil {
				t.Fatal(err)
			}
		}
		synctest.Wait()
		rows, err := b.readChatRows(t.Context(), dm)
		if err != nil || len(rows.parts) != 3 {
			t.Fatalf("could not read the claimed sends: %v", err)
		}
		if rows.parts[1].Status != corev1.MessageStatus_MESSAGE_STATUS_PENDING ||
			rows.parts[2].Status != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Errorf("send statuses are %s and %s; want pending and sent",
				rows.parts[1].Status, rows.parts[2].Status)
		}
		b.reportState(t, status.StateConnected, "")
		synctest.Wait()
		if len(took) != 2 {
			t.Errorf("the network took %d sends; want two, once each", len(took))
		}
	})
}

func chooseSendID(body string) networkid.MessageID {
	if body == sink.Sentinel {
		return "s1"
	}
	return "s2"
}

func TestASendCannotPassAnEarlierSendStillRunningInItsChat(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		started := make(chan struct{})
		upload := make(chan struct{})
		tookSecond := make(chan struct{})
		first := sink.Sentinel
		second := sink.Sentinel + " second"
		b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{
			send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				msgID := networkid.MessageID("s2")
				if msg.Content.Body == first {
					close(started)
					<-upload
					msgID = "s1"
				} else {
					close(tookSecond)
				}
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{
					ID: msgID, SenderID: me.Sender, Timestamp: time.Now(),
				}}, nil
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel))); err != nil {
			t.Fatal(err)
		}
		firstResult := make(chan error, 1)
		go func() { firstResult <- b.sendFromApp(t.Context(), dm, 9, first) }()
		<-started
		secondResult := make(chan error, 1)
		go func() { secondResult <- b.sendFromApp(t.Context(), dm, 10, second) }()

		time.Sleep(portalHandlerBackgroundAfter)
		synctest.Wait()
		select {
		case <-tookSecond:
			t.Error("the network took the second send while the first handler was still running")
		default:
		}
		close(upload)
		if err := <-firstResult; err != nil {
			t.Error(err)
		}
		if err := <-secondResult; err != nil {
			t.Error(err)
		}
		synctest.Wait()
		select {
		case <-tookSecond:
		default:
			t.Error("the second send did not reach the network after the first was released")
		}
	})
}
