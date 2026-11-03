//go:build recorder

package mobile

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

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

// A recorder build taps the real runtime's WhatsApp source, linked to the
// Noise-level fake WhatsApp (whatsapp_server_test.go): what whatsmeow
// dispatches is recorded from the connection on, and a send's result where
// whatsmeow returns it, all scrubbed. The runtime's own echo of the send is
// not WhatsApp's and is not recorded.
func TestARecorderBuildRecordsTheSourceBelowTheConnector(t *testing.T) {
	server := startFakeWhatsApp(t)
	dir := t.TempDir()
	runtime := openRecordingRuntime(t, dir, true)
	accountID := "60123456952"
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	peer := types.NewJID("209999956952", types.HiddenUserServer)
	createPortalRoom(t, runtime, accountID, peer.String())
	if _, err := runtime.store.RecordFirstWhatsAppLineage(context.Background(), localmatrix.WhatsAppBridgeID, accountID, "recorder-"+accountID); err != nil {
		t.Fatal(err)
	}
	// The fake has no Signal session to deliver a message through, so the
	// message is dispatched as whatsmeow dispatches a decrypted one.
	client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info:    types.MessageInfo{MessageSource: types.MessageSource{Chat: peer, Sender: peer}, ID: "3A5EC0DEDEADBEEF0001", Timestamp: time.Now(), PushName: "Rosa Lim"},
		Message: &waE2E.Message{Conversation: proto.String("Dinner at Rosa's tonight?")},
	})
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: peer.String()}
	sent := callSend[sendMessageResponse](t, runtime, "sendMessage", sendRequest(runtime, chat, map[string]any{"commandId": "recorded-1", "text": "Yes, eight works"}))
	if sent.Outcome != "saved" || sent.Record == nil || sent.Record.Status != "source_confirmed" {
		t.Fatalf("send = %+v", sent)
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	recording, report := readOnlyRecording(t, filepath.Join(dir, recorderDirectory))
	for _, original := range []string{accountID, "209999956952", "3A5EC0DEDEADBEEF0001", "Rosa", "Dinner", "tonight", "eight", "works"} {
		if strings.Contains(string(recording), original) {
			t.Errorf("%q survived the recorder's scrub", original)
		}
	}
	if !strings.Contains(string(report), `"recorder failures": 0`) || strings.Contains(string(report), "Rosa") {
		t.Errorf("report = %s", report)
	}
	assertRecordedSession(t, recording)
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

// assertRecordedSession checks the lines: the connection, the person's
// message, the send's result, and no event for the send's own echo.
func assertRecordedSession(t *testing.T, recording []byte) {
	t.Helper()
	entries, err := replay.ReadRecording(strings.NewReader(string(recording)))
	if err != nil {
		t.Fatal(err)
	}
	var connected, heard int
	var result *replay.SendResult
	for _, entry := range entries {
		switch value := entry.Decoded.(type) {
		case *events.Connected:
			connected++
		case *events.Message:
			if value.Info.IsFromMe {
				t.Errorf("the runtime's own echo of its send was recorded: %+v", value.Info)
			}
			heard++
		case *replay.SendResult:
			result = value
		}
		if entry.Kind == replay.KindWithheld {
			t.Errorf("withheld %s: %s", entry.Type, entry.Reason)
		}
	}
	if connected != 1 || heard != 1 || result == nil || result.Error != "" || result.Response.ID == "" ||
		result.Message.GetExtendedTextMessage().GetText() == "" || result.To.Server != types.HiddenUserServer {
		t.Fatalf("recorded %d connections, %d messages and send %+v from:\n%s", connected, heard, result, recording)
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

type panickingWriter struct{}

func (panickingWriter) Write([]byte) (int, error) { panic("a recorder bug") }

// A tap that panics loses that one observation, counted in the report; the
// panic never reaches whatsmeow's dispatch, so the connector still handles
// the event.
func TestATapThatPanicsLosesOnlyItsObservation(t *testing.T) {
	tap := &recorderTap{source: &nativeWhatsAppConnector{}, recorder: replay.NewRecorder(panickingWriter{}, []byte("key"), time.Now)}
	hook := clientTap{tap: tap}
	hook.OnWhatsAppEvent(&events.Connected{})
	hook.OnMatrixEvent(struct{}{}, 0, nil)
	tap.recordSend(types.JID{}, nil, whatsmeow.SendResponse{}, nil)
	if failures := tap.failures.Load(); failures != 3 {
		t.Fatalf("%d failures counted, want 3", failures)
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
