//go:build recorder

package whatsapp

import (
	"bytes"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types/events"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/replay"
	"telephone.computer/core/replay/replaytest"
)

// A client of a recording connector, through the hook the connector calls as the client connects, records each event
// whatsmeow dispatched, in order and of the type it was dispatched as, scrubbed under the recording's own key: none of
// the phone-sends case's message ids or users survive. The report counts no lost observation.
func TestARecordingConnectorsClientRecordsEachEventUnderTheRecordingsOwnKey(t *testing.T) {
	t.Parallel()
	entries, err := replay.ReadRecording(bytes.NewReader(replaytest.Case(t, "whatsapp", "phone-sends")))
	if err != nil {
		t.Fatal(err)
	}
	connector := &wa.WhatsAppConnector{}
	var out bytes.Buffer
	tap, err := Record(connector, &out)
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
	if lost, counted := report[replay.FailuresKey]; !counted || lost != 0 {
		t.Errorf("report = %v; want no lost observation counted", report)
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
			tap, err := Record(connector, &out)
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
	tap, err := Record(connector, &out)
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
	tap, err := Record(connector, &first)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Record(connector, &second); err == nil {
		t.Error("a connector that records was given a second recording")
	}
	tap.Close()
	again, err := Record(connector, &second)
	if err != nil {
		t.Fatalf("a connector whose recording closed could not record again: %v", err)
	}
	again.Close()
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

// panics reports whether call panicked.
func panics(call func()) (panicked bool) {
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
			tap, err := Record(connector, out)
			if err != nil {
				t.Fatal(err)
			}
			hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector})
			if !panics(func() { call(hook) }) {
				t.Error("the tap recovered its own panic")
			}
			report := tap.Close()
			entries, err := replay.ReadRecording(bytes.NewReader(out.Bytes()))
			if err != nil || len(entries) != 1 || entries[0].Kind != replay.KindWithheld || entries[0].Type != want ||
				!strings.HasSuffix(entries[0].Reason, ": panicked") || entries[0].Seq != 1 || report[replay.FailuresKey] != 1 {
				t.Errorf("report %v and recording %+v, %v; want one withheld line and one failure", report, entries, err)
			}
			err = replay.Approve(replaytest.Stage(t, out.Bytes(), report), replay.Approver)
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
	tap, err := Record(connector, out)
	if err != nil {
		t.Fatal(err)
	}
	hook := wa.NewMC(nil, &wa.WhatsAppClient{Main: connector})
	if !panics(func() { hook.OnWhatsAppEvent(&events.Connected{}) }) {
		t.Fatal("the tap recovered its own panic")
	}
	hook.OnWhatsAppEvent(&events.KeepAliveRestored{})
	report := tap.Close()
	entries, err := replay.ReadRecording(bytes.NewReader(out.Bytes()))
	if err != nil || len(entries) != 1 || entries[0].Kind != replay.KindEvent || entries[0].Seq != 2 {
		t.Fatalf("recording %+v, %v; want the next event after a gap", entries, err)
	}
	if report[replay.FailuresKey] != 1 {
		t.Errorf("report = %v; want the lost observation counted", report)
	}
	err = replay.Approve(replaytest.Stage(t, out.Bytes(), report), replay.Approver)
	if err == nil || !strings.Contains(err.Error(), "0 withheld line types and 1 anomalies") {
		t.Errorf("a recording with a gap was not refused for it: %v", err)
	}
}
