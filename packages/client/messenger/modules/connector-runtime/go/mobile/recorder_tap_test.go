//go:build recorder

package mobile

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/replay"
)

// openRecordingRuntime opens a WhatsApp runtime in dir; armed, it has the
// recorder directory beside its database.
func openRecordingRuntime(t *testing.T, dir string, armed bool) *Runtime {
	t.Helper()
	path := filepath.Join(dir, "whatsapp.db")
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if armed {
		if err := os.Mkdir(filepath.Join(dir, recorderDirectory), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	return runtime
}

// recordedEvents are the events of one type in a seed case recorded from the
// test number (the replay package's testdata), as whatsmeow dispatched them.
func recordedEvents[Event any](t *testing.T, name string) []Event {
	t.Helper()
	_, entries, err := replay.ReadCase(replay.CasePath(filepath.Join("..", "replay", "testdata"), name))
	if err != nil {
		t.Fatal(err)
	}
	var found []Event
	for _, entry := range entries {
		if event, ok := entry.Decoded.(Event); ok {
			found = append(found, event)
		}
	}
	if len(found) == 0 {
		t.Fatalf("%s holds no %T", name, *new(Event))
	}
	return found
}

// A recorder build taps the real runtime's WhatsApp source, linked to the
// Noise-level fake WhatsApp (whatsapp_server_test.go): what whatsmeow
// dispatches is recorded from the connection on, and a send's result where
// whatsmeow returns it, all scrubbed with the recording's own key, so none
// of the phone-sends case's ids survive. The runtime's own echo of the send
// is not WhatsApp's and is not recorded.
func TestARecorderBuildRecordsTheSourceBelowTheConnector(t *testing.T) {
	server := startFakeWhatsApp(t)
	dir := t.TempDir()
	runtime := openRecordingRuntime(t, dir, true)
	accountID := "60123456952"
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	messages := recordedEvents[*events.Message](t, "phone-sends")
	receipts := recordedEvents[*events.Receipt](t, "phone-sends")
	peer := messages[0].Info.Chat
	createPortalRoom(t, runtime, accountID, peer.String())
	if _, err := runtime.store.RecordFirstWhatsAppLineage(context.Background(), localmatrix.WhatsAppBridgeID, accountID, "recorder-"+accountID); err != nil {
		t.Fatal(err)
	}
	// The fake sends no message or receipt of its own, so the case's, typed
	// on the phone, are dispatched as whatsmeow dispatches them.
	originals := []string{accountID, "eight", "works"}
	for _, message := range messages {
		originals = append(originals, message.Info.Chat.User, message.Info.Sender.User, message.Info.ID)
		client.Client.DangerousInternals().DispatchEvent(message)
	}
	for _, receipt := range receipts {
		originals = append(originals, receipt.Chat.User, receipt.Sender.User, receipt.MessageSender.User)
		originals = append(originals, receipt.MessageIDs...)
		client.Client.DangerousInternals().DispatchEvent(receipt)
	}
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: peer.String()}
	sent := callSend[sendMessageResponse](t, runtime, "sendMessage", sendRequest(runtime, chat, map[string]any{"commandId": "recorded-1", "text": "Yes, eight works"}))
	if sent.Outcome != "saved" || sent.Record == nil || sent.Record.Status != "source_confirmed" {
		t.Fatalf("send = %+v", sent)
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	recording, report := readOnlyRecording(t, filepath.Join(dir, recorderDirectory))
	for _, original := range originals {
		if original != "" && strings.Contains(string(recording), original) {
			t.Errorf("%q survived the recorder's scrub", original)
		}
	}
	if !strings.Contains(string(report), `"recorder failures": 0`) {
		t.Errorf("report = %s", report)
	}
	assertRecordedSession(t, recording, len(messages), len(receipts))
}

func readOnlyRecording(t *testing.T, directory string) ([]byte, []byte) {
	t.Helper()
	recordings, err := filepath.Glob(filepath.Join(directory, "*.jsonl"))
	if err != nil || len(recordings) != 1 {
		t.Fatalf("recordings = %v, %v; want one", recordings, err)
	}
	recording, err := os.ReadFile(recordings[0])
	if err != nil {
		t.Fatal(err)
	}
	report, err := os.ReadFile(strings.TrimSuffix(recordings[0], ".jsonl") + ".report.json")
	if err != nil {
		t.Fatal(err)
	}
	return recording, report
}

// assertRecordedSession checks the lines: the connection, each dispatched
// message and receipt, the send's result, and no message for the send's own
// echo.
func assertRecordedSession(t *testing.T, recording []byte, messages, receipts int) {
	t.Helper()
	entries, err := replay.ReadRecording(strings.NewReader(string(recording)))
	if err != nil {
		t.Fatal(err)
	}
	var connected, heardMessages, heardReceipts int
	var result *replay.SendResult
	for _, entry := range entries {
		switch value := entry.Decoded.(type) {
		case *events.Connected:
			connected++
		case *events.Message:
			heardMessages++
		case *events.Receipt:
			heardReceipts++
		case *replay.SendResult:
			result = value
		}
		if entry.Kind == replay.KindWithheld {
			t.Errorf("withheld %s: %s", entry.Type, entry.Reason)
		}
	}
	if heardMessages > messages {
		t.Errorf("%d messages recorded for %d dispatched: the runtime's own echo of its send was recorded", heardMessages, messages)
	}
	if connected != 1 || heardMessages != messages || heardReceipts != receipts || result == nil || result.Error != "" || result.Response.ID == "" ||
		result.Message.GetExtendedTextMessage().GetText() == "" || result.To.Server != types.HiddenUserServer {
		t.Fatalf("recorded %d connections, %d messages, %d receipts and send %+v from:\n%s", connected, heardMessages, heardReceipts, result, recording)
	}
}

// A history notification whose blob is on the media host is followed by the
// chunk, fetched with whatsmeow's Download and decoded; one whose blob is
// gone is followed by the failure's kind. Both are scrubbed like the rest.
func TestARecorderBuildRecordsHistoryChunksAndTheOneItCouldNotFetch(t *testing.T) {
	server := startFakeWhatsApp(t)
	dir := t.TempDir()
	runtime := openRecordingRuntime(t, dir, true)
	client := connectFakeWhatsApp(t, server, runtime, "60123456954")
	plan := historyPlan{Conversations: 4, Messages: 12, Payloads: 2, Seed: 5}
	// The first upload of the run is chunk 0's: the host loses it.
	server.expire("/v/t62.7118-24/upload-1")
	for payload := range plan.Payloads {
		if err := sendHistory(context.Background(), client, plan, payload, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	recording, _ := readOnlyRecording(t, filepath.Join(dir, recorderDirectory))
	entries, err := replay.ReadRecording(strings.NewReader(string(recording)))
	if err != nil {
		t.Fatal(err)
	}
	var chunks []*events.HistorySync
	var failures []*replay.Failure
	for _, entry := range entries {
		switch value := entry.Decoded.(type) {
		case *events.HistorySync:
			chunks = append(chunks, value)
		case *replay.Failure:
			failures = append(failures, value)
		}
	}
	if len(failures) != 1 || failures[0].Error != "media_gone" || len(chunks) != 1 ||
		len(chunks[0].Data.GetConversations()) != plan.Conversations/2 || chunks[0].Notification.GetChunkOrder() != 2 {
		t.Fatalf("chunks %v and failures %+v from:\n%s", chunks, failures, recording)
	}
	for index := range plan.Conversations {
		if user := plan.chat(index).User; strings.Contains(string(recording), user) {
			t.Errorf("conversation %s survived the scrub", user)
		}
	}
}

// panickingWrites is a recording whose first writes panic, as a recorder bug
// would; the writes after them work.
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

func panics(call func()) (panicked bool) {
	defer func() { panicked = recover() != nil }()
	call()
	return false
}

// approved writes a recording to a file and approves it as the security
// engineer would.
func approved(t *testing.T, recording []byte) error {
	t.Helper()
	path := filepath.Join(t.TempDir(), "recording.jsonl")
	if err := os.WriteFile(path, recording, 0o600); err != nil {
		t.Fatal(err)
	}
	return replay.Approve(path, replay.Approver, time.Now())
}

// A tap call that panics is not recovered (proposal 0002): the panic goes on
// into whatsmeow's dispatch, or the send that called the tap. It leaves a
// withheld line after the number its lost line used, and a count in the
// report, so Approve refuses the recording.
func TestATapThatPanicsLeavesARecordingThatCannotBeApproved(t *testing.T) {
	for want, call := range map[string]func(clientTap){
		"*events.Connected":    func(hook clientTap) { hook.OnWhatsAppEvent(&events.Connected{}) },
		"*replay.MatrixResult": func(hook clientTap) { hook.OnMatrixEvent(struct{}{}, 0, nil) },
		"*replay.SendResult":   func(hook clientTap) { hook.tap.recordSend(types.JID{}, nil, whatsmeow.SendResponse{}, nil) },
	} {
		out := &panickingWrites{panics: 1}
		tap := &recorderTap{source: &nativeWhatsAppConnector{}, recorder: replay.NewRecorder(out, []byte("key"), time.Now)}
		if !panics(func() { call(clientTap{tap: tap}) }) {
			t.Errorf("%s: the tap recovered its own panic", want)
		}
		entries, err := replay.ReadRecording(bytes.NewReader(out.Bytes()))
		if err != nil || len(entries) != 1 || entries[0].Kind != replay.KindWithheld || entries[0].Type != want ||
			!strings.HasSuffix(entries[0].Reason, ": panicked") || entries[0].Seq != 1 || tap.failures.Load() != 1 {
			t.Errorf("%s: %d failures and recording %+v, %v; want one withheld line", want, tap.failures.Load(), entries, err)
		}
		if err := approved(t, out.Bytes()); err == nil || !strings.Contains(err.Error(), "1 withheld line types and 1 anomalies") {
			t.Errorf("%s: a recording with a hole was not refused for it: %v", want, err)
		}
	}
}

// When the withheld line is lost too, the next line's number shows the hole.
func TestATapThatPanicsTwiceLeavesAGapThatCannotBeApproved(t *testing.T) {
	out := &panickingWrites{panics: 2}
	tap := &recorderTap{source: &nativeWhatsAppConnector{}, recorder: replay.NewRecorder(out, []byte("key"), time.Now)}
	hook := clientTap{tap: tap}
	if !panics(func() { hook.OnWhatsAppEvent(&events.Connected{}) }) {
		t.Fatal("the tap recovered its own panic")
	}
	hook.OnWhatsAppEvent(&events.KeepAliveRestored{})
	entries, err := replay.ReadRecording(bytes.NewReader(out.Bytes()))
	if err != nil || len(entries) != 1 || entries[0].Kind != replay.KindEvent || entries[0].Seq != 2 {
		t.Fatalf("recording %+v, %v; want the next event after a gap", entries, err)
	}
	if err := approved(t, out.Bytes()); err == nil || !strings.Contains(err.Error(), "0 withheld line types and 1 anomalies") {
		t.Errorf("a recording with a gap was not refused for it: %v", err)
	}
}

// Without the recorder directory a recorder build records nothing.
func TestAnUnarmedRecorderBuildRecordsNothing(t *testing.T) {
	server := startFakeWhatsApp(t)
	dir := t.TempDir()
	runtime := openRecordingRuntime(t, dir, false)
	connectFakeWhatsApp(t, server, runtime, "60123456953")
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, recorderDirectory)); !os.IsNotExist(err) {
		t.Fatalf("an unarmed runtime made %s: %v", recorderDirectory, err)
	}
}
