//go:build recorder

package whatsapp

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/harness/phone"
	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/replay"
)

// A client of a recording connector, through the hook the connector calls as the client connects, records each event
// whatsmeow dispatched, in order and of the type it was dispatched as, scrubbed under the recording's own key: none of
// the phone-sends case's message ids or users survive. The report counts no lost observation.
func TestARecordingConnectorsClientRecordsEachEventUnderTheRecordingsOwnKey(t *testing.T) {
	t.Parallel()
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", "phone-sends")))
	if err != nil {
		t.Fatal(err)
	}
	connector := &wa.WhatsAppConnector{}
	var out bytes.Buffer
	tap, err := StartRecorderTap(connector, &out)
	if err != nil {
		t.Fatal(err)
	}
	hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector})
	var dispatched, originals []string
	for _, entry := range entries {
		if entry.Kind != replay.KindEvent {
			continue
		}
		hook.OnWhatsAppEvent(entry.Decoded)
		dispatched = append(dispatched, entry.Type)
		switch event := entry.Decoded.(type) {
		case *events.Message:
			originals = append(originals, event.Info.ID, event.Info.Chat.User, event.Info.Sender.User)
		case *events.Receipt:
			originals = append(originals, event.Chat.User, event.Sender.User)
			originals = append(originals, event.MessageIDs...)
		}
	}
	report := tap.Close()
	recording := out.String()
	recorded, err := replay.ReadRecording(strings.NewReader(recording))
	if err != nil {
		t.Fatal(err)
	}
	var types []string
	for _, entry := range recorded {
		if entry.Kind != replay.KindEvent {
			t.Errorf("line %d is %s (%s), not an event", entry.Seq, entry.Kind, entry.Reason)
		}
		types = append(types, entry.Type)
	}
	if !slices.Equal(types, dispatched) {
		t.Errorf("recorded %q; want what was dispatched, %q", types, dispatched)
	}
	for _, original := range originals {
		if original != "" && strings.Contains(recording, original) {
			t.Errorf("%q survived the scrub", original)
		}
	}
	if lost, counted := report[replay.ReportFailuresKey]; !counted || lost != 0 {
		t.Errorf("report = %v; want no lost observation counted", report)
	}
}

// A key shared by two recordings would link their mapped ids, and one written down would reverse them: each tap draws
// its own, which neither recording holds, so the same message is mapped apart in each.
func TestEachRecordingIsScrubbedUnderAKeyOfItsOwn(t *testing.T) {
	t.Parallel()
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", "phone-sends")))
	if err != nil {
		t.Fatal(err)
	}
	record := func() string {
		connector := &wa.WhatsAppConnector{}
		var out bytes.Buffer
		tap, err := StartRecorderTap(connector, &out)
		if err != nil {
			t.Fatal(err)
		}
		hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector})
		for _, entry := range entries {
			if entry.Kind == replay.KindEvent {
				hook.OnWhatsAppEvent(entry.Decoded)
			}
		}
		tap.Close()
		recorded, err := replay.ReadRecording(&out)
		if err != nil {
			t.Fatal(err)
		}
		for _, entry := range recorded {
			if message, ok := entry.Decoded.(*events.Message); ok {
				return message.Info.ID
			}
		}
		t.Fatal("the recording holds no message")
		return ""
	}
	if first, second := record(), record(); first == second {
		t.Errorf("two recordings of one message mapped its id to %s alike", first)
	}
}

// The connector's result for a Matrix event is recorded as the event's type, without its package, and the kind of its
// error, never the error's text. Each of bridgev2's aliases of one generic type is named by its alias, so a replay can
// tell a mute from a room tag, and the scrub keeps the name.
func TestAMatrixEventIsRecordedByItsTypeAndTheKindOfItsError(t *testing.T) {
	t.Parallel()
	for name, event := range map[string]any{
		"matrixmessage":              &bridgev2.MatrixMessage{},
		"matrixreaction":             &bridgev2.MatrixReaction{},
		"matrixroomname":             &bridgev2.MatrixRoomName{},
		"matrixroomavatar":           &bridgev2.MatrixRoomAvatar{},
		"matrixroomtopic":            &bridgev2.MatrixRoomTopic{},
		"matrixdisappearingtimer":    &bridgev2.MatrixDisappearingTimer{},
		"matrixmarkedunread":         &bridgev2.MatrixMarkedUnread{},
		"matrixmute":                 &bridgev2.MatrixMute{},
		"matrixroomtag":              &bridgev2.MatrixRoomTag{},
		"matrixdeletechat":           &bridgev2.MatrixDeleteChat{},
		"matrixacceptmessagerequest": &bridgev2.MatrixAcceptMessageRequest{},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			connector := &wa.WhatsAppConnector{}
			var out bytes.Buffer
			tap, err := StartRecorderTap(connector, &out)
			if err != nil {
				t.Fatal(err)
			}
			hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector})
			hook.OnMatrixEvent(event, time.Second, nil)
			hook.OnMatrixEvent(event, time.Second, fmt.Errorf("handling: %w", whatsmeow.ErrNotConnected))
			tap.Close()
			recorded, err := replay.ReadRecording(&out)
			if err != nil {
				t.Fatal(err)
			}
			var results []replay.MatrixResult
			for _, entry := range recorded {
				if result, ok := entry.Decoded.(*replay.MatrixResult); ok {
					results = append(results, *result)
				}
			}
			want := []replay.MatrixResult{{Event: name}, {Event: name, Error: "not_connected"}}
			if !slices.Equal(results, want) {
				t.Errorf("recorded %+v; want %+v", results, want)
			}
		})
	}
}

// Only a client of a connector that records is tapped: another connector's client, and a client that connects after
// its connector's recording closed, record nothing.
func TestOnlyAClientOfARecordingConnectorIsTapped(t *testing.T) {
	t.Parallel()
	connector := &wa.WhatsAppConnector{}
	var out bytes.Buffer
	tap, err := StartRecorderTap(connector, &out)
	if err != nil {
		t.Fatal(err)
	}
	other := wa.NewMC(nil, &wa.WhatsAppClient{Main: &wa.WhatsAppConnector{}})
	other.OnWhatsAppEvent(&events.Connected{})
	other.OnMatrixEvent(&bridgev2.MatrixMessage{}, time.Second, nil)
	tap.Close()
	late := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector})
	late.OnWhatsAppEvent(&events.Connected{})
	late.OnMatrixEvent(&bridgev2.MatrixMessage{}, time.Second, nil)
	if out.Len() != 0 {
		t.Errorf("recorded what no recording's client observed:\n%s", out.String())
	}
}

// A connector records once at a time: a second recording is refused until the first closes.
func TestAConnectorRecordsOnceAtATime(t *testing.T) {
	t.Parallel()
	connector := &wa.WhatsAppConnector{}
	var first, second bytes.Buffer
	tap, err := StartRecorderTap(connector, &first)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := StartRecorderTap(connector, &second); err == nil {
		t.Error("a connector that records was given a second recording")
	}
	tap.Close()
	again, err := StartRecorderTap(connector, &second)
	if err != nil {
		t.Fatalf("a connector whose recording closed could not record again: %v", err)
	}
	again.Close()
}

// readNotifications reads the pairing-history case's two kinds of history notification: the first message whose chunk
// is inline, and the last whose chunk the phone uploaded, with that chunk, as the case recorded it after the message:
// one that holds conversations.
func readNotifications(recording []byte) (inline, uploaded *events.Message, chunk *events.HistorySync, err error) {
	entries, err := replay.ReadRecording(bytes.NewReader(recording))
	if err != nil {
		return nil, nil, nil, err
	}
	var last *events.Message
	for _, entry := range entries {
		switch value := entry.Decoded.(type) {
		case *events.Message:
			notice := value.Message.GetProtocolMessage().GetHistorySyncNotification()
			if notice != nil && notice.InitialHistBootstrapInlinePayload != nil && inline == nil {
				inline = value
			} else if notice != nil && notice.InitialHistBootstrapInlinePayload == nil {
				last = value
			}
		case *events.HistorySync:
			if len(value.Data.GetConversations()) > 0 {
				uploaded, chunk = last, value
			}
		}
	}
	if inline == nil || uploaded == nil {
		return nil, nil, nil, errors.New("the case lacks an inline chunk or an uploaded one with conversations")
	}
	return inline, uploaded, chunk, nil
}

// uploadChunk puts chunk on the client's media host, as the phone uploads a history chunk, and points notice at it, as
// the phone names the chunk it uploaded. It returns the upload's direct path.
func uploadChunk(ctx context.Context, client *whatsmeow.Client, chunk *events.HistorySync,
	notice *waE2E.HistorySyncNotification) (string, error) {
	blob, err := replay.EncodeHistory(chunk.Data)
	if err != nil {
		return "", err
	}
	uploaded, err := client.Upload(ctx, blob, whatsmeow.MediaHistory)
	if err != nil {
		return "", err
	}
	notice.DirectPath, notice.MediaKey = proto.String(uploaded.DirectPath), uploaded.MediaKey
	notice.FileSHA256, notice.FileEncSHA256 = uploaded.FileSHA256, uploaded.FileEncSHA256
	notice.FileLength = proto.Uint64(uploaded.FileLength)
	return uploaded.DirectPath, nil
}

// describeLines describes each line of a recording by its kind and type, a failure with what failed and its error's
// kind, and a chunk with whether it holds every conversation of the one uploaded.
func describeLines(recording string, uploaded *events.HistorySync) ([]string, error) {
	entries, err := replay.ReadRecording(strings.NewReader(recording))
	if err != nil {
		return nil, err
	}
	var lines []string
	for _, entry := range entries {
		line := entry.Kind + " " + entry.Type
		switch value := entry.Decoded.(type) {
		case *replay.Failure:
			line += " " + value.Of + " " + value.Error
		case *events.HistorySync:
			if len(value.Data.GetConversations()) == len(uploaded.Data.GetConversations()) {
				line += " with every conversation"
			}
		}
		lines = append(lines, line)
	}
	return lines, nil
}

// listChunkIDs lists a chunk's conversations' ids and its messages'.
func listChunkIDs(chunk *events.HistorySync) []string {
	var ids []string
	for _, conversation := range chunk.Data.GetConversations() {
		ids = append(ids, conversation.GetID())
		for _, message := range conversation.GetMessages() {
			ids = append(ids, message.GetMessage().GetKey().GetID())
		}
	}
	return ids
}

// A history notification's chunk is fetched in the client's dispatch, with whatsmeow's Download from WhatsApp's media
// host, and recorded after the notification, decoded and scrubbed under the recording's key: none of its
// conversations' or messages' ids survive. A chunk the host no longer holds is recorded as a failure of its kind, and a
// chunk inline in its notification is not fetched. Nor is the chunk of a notification from anyone but the account
// itself, which whatsmeow and the connector both ignore. Once the bridge stops, a fetch is canceled at once, so a stop
// waits on no fetch. The phone uploads the pairing-history case's chunk to the fake.
func TestAHistoryNotificationsChunkIsFetchedAndRecordedAfterIt(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		inline, gone, fromOther, stopped bool
		want                             []string
	}{
		"on the media host": {
			want: []string{"event *events.Message", "history_chunk *events.HistorySync with every conversation"}},
		"gone from the media host": {gone: true,
			want: []string{"event *events.Message", "history_chunk *replay.Failure history_chunk media_gone"}},
		"inline":            {inline: true, want: []string{"event *events.Message"}},
		"from someone else": {fromOther: true, want: []string{"event *events.Message"}},
		"once the bridge stops": {stopped: true,
			want: []string{"event *events.Message", "history_chunk *replay.Failure history_chunk canceled"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				inline, uploaded, chunk, err := readNotifications(recordings.ReadCase(t, "whatsapp", "pairing-history"))
				if err != nil {
					t.Fatal(err)
				}
				server := phone.New(t)
				client := server.LinkDevice("15550000001")
				connector := &wa.WhatsAppConnector{}
				var out bytes.Buffer
				tap, err := StartRecorderTap(connector, &out)
				if err != nil {
					t.Fatal(err)
				}
				hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector, Client: client})
				bridge, stop := context.WithCancel(context.Background()) // the bridge's background, as the connector sets it
				defer stop()
				client.BackgroundEventCtx = bridge
				if err := client.Connect(); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				if !client.IsLoggedIn() {
					t.Fatal("the client did not log in")
				}
				message := inline
				if !test.inline {
					notice := uploaded.Message.GetProtocolMessage().GetHistorySyncNotification()
					directPath, err := uploadChunk(t.Context(), client, chunk, notice)
					if err != nil {
						t.Fatal(err)
					}
					if test.gone {
						server.ExpireMedia(directPath)
					}
					uploaded.Info.IsFromMe = !test.fromOther
					message = uploaded
				}
				if test.stopped {
					stop()
				}
				hook.OnWhatsAppEvent(message)
				report := tap.Close()
				recording := out.String()
				if lines, err := describeLines(recording, chunk); err != nil || !slices.Equal(lines, test.want) {
					t.Errorf("recorded %q, %v; want %q", lines, err, test.want)
				}
				for _, id := range listChunkIDs(chunk) {
					if id != "" && strings.Contains(recording, id) {
						t.Errorf("%q survived the scrub", id)
					}
				}
				if lost, counted := report[replay.ReportFailuresKey]; !counted || lost != 0 {
					t.Errorf("report = %v; want no lost observation counted", report)
				}
			})
		})
	}
}

// A media file is a photo's or a voice note's own bytes, which the scrubber cannot fill: the tap records the message
// that names it, its keys and path mapped, and fetches nothing from the media host. The app-send-audio case's voice
// note arrives here as the phone's, its file on the fake's media host.
func TestTheTapFetchesNoMediaFile(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", "app-send-audio")))
		if err != nil {
			t.Fatal(err)
		}
		var audio *waE2E.AudioMessage
		for _, entry := range entries {
			if sent, ok := entry.Decoded.(*replay.SendResult); ok && sent.Message.GetAudioMessage() != nil {
				audio = sent.Message.GetAudioMessage()
			}
		}
		if audio == nil {
			t.Fatal("the case sends no voice note")
		}
		server := phone.New(t)
		client := server.LinkDevice("15550000001")
		connector := &wa.WhatsAppConnector{}
		var out bytes.Buffer
		tap, err := StartRecorderTap(connector, &out)
		if err != nil {
			t.Fatal(err)
		}
		hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector, Client: client})
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		uploaded, err := client.Upload(t.Context(), []byte("a voice note's own bytes"), whatsmeow.MediaAudio)
		if err != nil {
			t.Fatal(err)
		}
		audio.URL, audio.DirectPath = proto.String(uploaded.URL), proto.String(uploaded.DirectPath)
		audio.MediaKey = uploaded.MediaKey
		audio.FileSHA256, audio.FileEncSHA256 = uploaded.FileSHA256, uploaded.FileEncSHA256
		audio.FileLength = proto.Uint64(uploaded.FileLength)
		peer := types.NewJID("15550000002", types.DefaultUserServer)
		hook.OnWhatsAppEvent(&events.Message{
			Info:    types.MessageInfo{MessageSource: types.MessageSource{Chat: peer, Sender: peer}, ID: "3EB0A0D10000000001"},
			Message: &waE2E.Message{AudioMessage: audio},
		})
		synctest.Wait()
		tap.Close()
		lines, err := describeLines(out.String(), nil)
		if err != nil || !slices.Equal(lines, []string{"event *events.Message"}) {
			t.Errorf("recorded %q, %v; want the message alone", lines, err)
		}
		if fetches := server.CountMediaFetches(uploaded.DirectPath); fetches != 0 {
			t.Errorf("the tap fetched the voice note %d times", fetches)
		}
	})
}

// panickingWrites is a recording whose first writes panic, as a recorder bug would; the writes after them work.
type panickingWrites struct {
	bytes.Buffer
	panics int
}

func (w *panickingWrites) Write(data []byte) (int, error) {
	if w.panics > 0 {
		w.panics--
		panic("a recorder bug")
	}
	return w.Buffer.Write(data)
}

func callPanics(call func()) (panicked bool) {
	defer func() { panicked = recover() != nil }()
	call()
	return false
}

// A tap call that panics is not recovered (proposal 0002): the panic goes on into whatsmeow's dispatch, or into the
// connector's Matrix handler. It leaves a withheld line, after the number its lost line used, and a count in the
// report, so the security engineer cannot approve the recording.
func TestATapThatPanicsLeavesARecordingThatCannotBeApproved(t *testing.T) {
	t.Parallel()
	for want, call := range map[string]func(hook mcHook){
		"*events.Connected":    func(hook mcHook) { hook.OnWhatsAppEvent(&events.Connected{}) },
		"*replay.MatrixResult": func(hook mcHook) { hook.OnMatrixEvent(&bridgev2.MatrixMessage{}, 0, nil) },
	} {
		t.Run(want, func(t *testing.T) {
			t.Parallel()
			connector := &wa.WhatsAppConnector{}
			out := &panickingWrites{panics: 1}
			tap, err := StartRecorderTap(connector, out)
			if err != nil {
				t.Fatal(err)
			}
			hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector})
			if !callPanics(func() { call(hook) }) {
				t.Error("the tap recovered its own panic")
			}
			report := tap.Close()
			entries, err := replay.ReadRecording(bytes.NewReader(out.Bytes()))
			if err != nil || len(entries) != 1 || entries[0].Kind != replay.KindWithheld || entries[0].Type != want ||
				!strings.HasSuffix(entries[0].Reason, ": panicked") || entries[0].Seq != 1 ||
				report[replay.ReportFailuresKey] != 1 {
				t.Errorf("report %v and recording %+v, %v; want one withheld line and one failure", report, entries, err)
			}
			err = replay.ApproveReview(recordings.Stage(t, out.Bytes(), report), replay.ReviewApprover)
			if err == nil || !strings.Contains(err.Error(), "1 withheld line types and 1 anomalies") {
				t.Errorf("a recording with a hole was not refused for it: %v", err)
			}
		})
	}
}

// When the withheld line is lost too, the next line's number shows the hole, and the report counts the lost
// observation.
func TestATapThatPanicsTwiceLeavesAGapThatCannotBeApproved(t *testing.T) {
	t.Parallel()
	connector := &wa.WhatsAppConnector{}
	out := &panickingWrites{panics: 2}
	tap, err := StartRecorderTap(connector, out)
	if err != nil {
		t.Fatal(err)
	}
	hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector})
	if !callPanics(func() { hook.OnWhatsAppEvent(&events.Connected{}) }) {
		t.Fatal("the tap recovered its own panic")
	}
	hook.OnWhatsAppEvent(&events.KeepAliveRestored{})
	report := tap.Close()
	entries, err := replay.ReadRecording(bytes.NewReader(out.Bytes()))
	if err != nil || len(entries) != 1 || entries[0].Kind != replay.KindEvent || entries[0].Seq != 2 {
		t.Fatalf("recording %+v, %v; want the next event after a gap", entries, err)
	}
	if report[replay.ReportFailuresKey] != 1 {
		t.Errorf("report = %v; want the lost observation counted", report)
	}
	err = replay.ApproveReview(recordings.Stage(t, out.Bytes(), report), replay.ReviewApprover)
	if err == nil || !strings.Contains(err.Error(), "0 withheld line types and 1 anomalies") {
		t.Errorf("a recording with a gap was not refused for it: %v", err)
	}
}
