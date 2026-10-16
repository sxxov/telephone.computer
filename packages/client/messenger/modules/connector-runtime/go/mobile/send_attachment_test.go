package mobile

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// Sending photos, files and places (M8), through mautrix-whatsapp's own
// conversion and whatsmeow's own upload against fakeWhatsApp
// (whatsapp_server_test.go).

// sendFixture is one connected WhatsApp account with a direct chat.
type sendFixture struct {
	server  *fakeWhatsApp
	runtime *Runtime
	client  *wa.WhatsAppClient
	chat    chatRef
	peer    types.JID
	ownLID  types.JID
}

func newSendFixture(t *testing.T, accountID string) *sendFixture {
	t.Helper()
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	// The test reads what a send put on the wire from the retry store.
	client.Client.UseRetryMessageStore = true
	peer := types.NewJID("2099999"+accountID[len(accountID)-4:], types.HiddenUserServer)
	createPortalRoom(t, runtime, accountID, peer.String())
	if _, err := runtime.store.RecordFirstWhatsAppLineage(context.Background(), localmatrix.WhatsAppBridgeID, accountID, "send-attachment-"+accountID); err != nil {
		t.Fatal(err)
	}
	return &sendFixture{server: server, runtime: runtime, client: client, peer: peer,
		ownLID: types.NewJID(accountID+"99", types.HiddenUserServer),
		chat:   chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: peer.String()}}
}

func (fixture *sendFixture) sendAttachment(t *testing.T, commandID string, extra map[string]any) sendMessageResponse {
	t.Helper()
	fields := map[string]any{"commandId": commandID}
	for key, value := range extra {
		fields[key] = value
	}
	response := callSend[sendAttachmentResponse](t, fixture.runtime, "sendAttachment", sendRequest(fixture.runtime, fixture.chat, fields))
	return sendMessageResponse(response)
}

// outboxRow is what the runtime keeps of one command.
func (fixture *sendFixture) outboxCount(t *testing.T) int {
	t.Helper()
	var count int
	if err := fixture.runtime.db.QueryRow(`SELECT count(*) FROM local_send_outbox`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

// sentMessage is the message a command put on the wire, as whatsmeow kept it.
func (fixture *sendFixture) sentMessage(t *testing.T, commandID string) (string, *waE2E.Message) {
	t.Helper()
	var rawID string
	err := fixture.runtime.db.QueryRow(`SELECT source_transaction_id FROM local_send_outbox WHERE account_id=? AND command_id=?`,
		fixture.chat.AccountID, commandID).Scan(&rawID)
	if err != nil {
		t.Fatal(err)
	}
	format, plain, err := fixture.client.Client.Store.EventBuffer.GetOutgoingEvent(context.Background(), fixture.peer, types.EmptyJID, rawID)
	if err != nil || format != "wa" {
		t.Fatalf("retry store of %s: format %q, %v", commandID, format, err)
	}
	var message waE2E.Message
	if err := proto.Unmarshal(plain, &message); err != nil {
		t.Fatal(err)
	}
	return rawID, &message
}

// echo delivers a sent message back as WhatsApp does to the account's other
// devices, with the id the send used.
func (fixture *sendFixture) echo(rawID string, message *waE2E.Message, after time.Duration) {
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: fixture.peer, Sender: fixture.ownLID, IsFromMe: true},
			ID:            types.MessageID(rawID), Timestamp: time.Now().Truncate(time.Second).Add(after),
		},
		Message: message,
	})
}

func writeJPEG(t *testing.T, dir, name string, width int) (string, []byte) {
	t.Helper()
	canvas := image.NewRGBA(image.Rect(0, 0, width, width/2))
	for y := range width / 2 {
		for x := range width {
			canvas.SetRGBA(x, y, color.RGBA{0x20 ^ uint8(x), 0x4d, 0x75 ^ uint8(y), 0xff})
		}
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, canvas, nil); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, encoded.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return path, encoded.Bytes()
}

func fileURI(path string) string {
	return (&url.URL{Scheme: "file", Path: path}).String()
}

func TestWhatsAppSendsAPhotoAFileAndALocationThatEchoWithTheirCommandIds(t *testing.T) {
	fixture := newSendFixture(t, "60123456870")
	dir := t.TempDir()
	photoPath, photo := writeJPEG(t, dir, "lunch.jpg", 64)
	notes := []byte("Booked for 12:30. Bring the deposit slip.\n")
	notesPath := filepath.Join(dir, "notes.txt")
	if err := os.WriteFile(notesPath, notes, 0o600); err != nil {
		t.Fatal(err)
	}

	sends := map[string]map[string]any{
		"photo-1": {"caption": "The lunch place", "file": map[string]any{"kind": "image", "uri": fileURI(photoPath), "name": "lunch.jpg"}},
		"file-1":  {"file": map[string]any{"kind": "file", "uri": fileURI(notesPath), "name": "notes.txt", "mime": "text/plain"}},
		"place-1": {"caption": "KLCC", "location": map[string]any{"latitudeE6": 3139000, "longitudeE6": 101686900}},
	}
	for _, commandID := range []string{"photo-1", "file-1", "place-1"} {
		sent := fixture.sendAttachment(t, commandID, sends[commandID])
		if sent.Outcome != "saved" || sent.Record == nil || sent.Record.Status != "source_confirmed" ||
			sent.Record.Attachment == nil || sent.Record.Echo != nil || sent.Record.CommandID != commandID {
			t.Fatalf("send %s = %+v", commandID, sent)
		}
	}
	if acked, uploaded := fixture.server.sends(), fixture.server.uploaded(); acked != 3 || uploaded != 2 {
		t.Fatalf("the source took %d messages and %d files; want 3 and 2", acked, uploaded)
	}
	// The same command id sends nothing again.
	again := fixture.sendAttachment(t, "photo-1", sends["photo-1"])
	if again.Outcome != "saved" || again.Record == nil || fixture.server.sends() != 3 || fixture.server.uploaded() != 2 {
		t.Fatalf("a repeated command sent again: %+v, %d messages", again, fixture.server.sends())
	}

	// What went to the source: the file, the caption and the place.
	photoID, photoMessage := fixture.sentMessage(t, "photo-1")
	image := photoMessage.GetImageMessage()
	if image.GetMimetype() != "image/jpeg" || image.GetCaption() != "The lunch place" || image.GetFileLength() == 0 || image.GetWidth() != 64 {
		t.Fatalf("image message = %+v", image)
	}
	fileID, fileMessage := fixture.sentMessage(t, "file-1")
	document := fileMessage.GetDocumentMessage()
	if document.GetFileName() != "notes.txt" || document.GetCaption() != "" || document.GetFileLength() == 0 {
		t.Fatalf("document message = %+v", document)
	}
	placeID, placeMessage := fixture.sentMessage(t, "place-1")
	place := placeMessage.GetLocationMessage()
	if place.GetDegreesLatitude() != 3.139 || place.GetDegreesLongitude() != 101.6869 || place.GetComment() != "KLCC" {
		t.Fatalf("location message = %+v", place)
	}

	// The source echoes each to the account's other devices; each echo
	// reconciles with its command, and the photo and file read back.
	hints := &mediaHints{handles: make(chan string, 64), chats: make(chan struct{}, 1)}
	fixture.runtime.SetLocalChangeSink(hints)
	fixture.echo(photoID, photoMessage, 0)
	fixture.echo(fileID, fileMessage, time.Second)
	fixture.echo(placeID, placeMessage, 2*time.Second)
	for _, commandID := range []string{"photo-1", "file-1", "place-1"} {
		record := eventually(t, "the echo of "+commandID, func() (*sendRecord, bool) {
			status := callSend[readSendStatusResponse](t, fixture.runtime, "readSendStatus", sendRequest(fixture.runtime, fixture.chat, map[string]any{"commandId": commandID}))
			return status.Record, status.Record != nil && status.Record.Echo != nil
		})
		if record.Status != "source_confirmed" || record.Text != nil || record.Attachment != nil || record.CommandID != commandID {
			t.Fatalf("echoed %s = %+v", commandID, record)
		}
	}
	timeline := callNative[readTimelineResponse](t, fixture.runtime, "readTimeline",
		nativeRequest(t, fixture.runtime, map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.chat.AccountID, fixture.chat.ConversationID), "limit": 10})).Events
	if len(timeline) != 3 {
		t.Fatalf("timeline has %d events, want the 3 sends: %+v", len(timeline), timeline)
	}
	placeEvent, fileEvent, photoEvent := timeline[0], timeline[1], timeline[2]
	if photoEvent.Media == nil || photoEvent.MediaKind == nil || *photoEvent.MediaKind != "image" || photoEvent.Text != "The lunch place" ||
		photoEvent.MediaSize == nil || *photoEvent.MediaSize != int64(len(photo)) {
		t.Fatalf("photo event = %+v", photoEvent)
	}
	if fileEvent.Media == nil || fileEvent.MediaKind == nil || *fileEvent.MediaKind != "file" || fileEvent.MediaName == nil || *fileEvent.MediaName != "notes.txt" ||
		fileEvent.MediaSize == nil || *fileEvent.MediaSize != int64(len(notes)) {
		t.Fatalf("file event = %+v", fileEvent)
	}
	// The source shows a place by its coordinates; the caption rode along as its comment.
	if placeEvent.Media != nil || !strings.Contains(placeEvent.Text, "3.1390° N 101.6869° E") {
		t.Fatalf("place event = %+v", placeEvent)
	}
	expectMediaFile(t, fixture.runtime, hints, *photoEvent.Media, "image/jpeg", photo)
	expectMediaFile(t, fixture.runtime, hints, *fileEvent.Media, "text/plain", notes)
}

func TestWhatsAppRefusesWhatItsNetworkDoesNotTakeBeforeSendingAnything(t *testing.T) {
	fixture := newSendFixture(t, "60123456871")
	dir := t.TempDir()
	write := func(name string, data []byte) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	huge := write("huge.bin", nil)
	if err := os.Truncate(huge, nativeSendAttachmentMaxBytes+1); err != nil {
		t.Fatal(err)
	}
	sound := write("sound.wav", append([]byte("RIFF\x24\x00\x00\x00WAVEfmt "), make([]byte, 64)...))
	picture := write("scan.heic", []byte("not a real picture"))
	file := func(kind, path string, extra map[string]any) map[string]any {
		fields := map[string]any{"kind": kind, "uri": fileURI(path), "name": filepath.Base(path)}
		for key, value := range extra {
			fields[key] = value
		}
		return map[string]any{"file": fields}
	}
	refusals := 0
	for name, request := range map[string]map[string]any{
		"a type WhatsApp takes no audio of": file("audio", sound, nil),
		"a picture type it does not take":   file("image", picture, map[string]any{"mime": "image/heic"}),
		"a file over the send bound":        file("file", huge, nil),
		"a file that is not there":          file("file", filepath.Join(dir, "gone.txt"), nil),
		"a directory":                       file("file", dir, nil),
		"a caption on audio":                {"caption": "hi", "file": file("audio", write("clip.mp3", []byte("ID3\x04\x00\x00\x00\x00\x00\x00")), map[string]any{"mime": "audio/mpeg"})["file"]},
	} {
		refusals++
		if sent := fixture.sendAttachment(t, fmt.Sprintf("refused-%d", refusals), request); sent.Outcome != "refused" || sent.Record != nil {
			t.Errorf("%s: %+v", name, sent)
		}
	}
	if fixture.outboxCount(t) != 0 || fixture.server.sends() != 0 || fixture.server.uploaded() != 0 {
		t.Fatalf("a refused send left %d commands, %d messages and %d files", fixture.outboxCount(t), fixture.server.sends(), fixture.server.uploaded())
	}
	// Exactly one of file and location.
	for name, request := range map[string]map[string]any{
		"neither": {},
		"both":    {"file": file("file", sound, nil)["file"], "location": map[string]any{"latitudeE6": 1, "longitudeE6": 1}},
	} {
		fields := map[string]any{"commandId": "malformed-" + name}
		for key, value := range request {
			fields[key] = value
		}
		if _, err := fixture.runtime.Call("sendAttachment", sendRequest(fixture.runtime, fixture.chat, fields)); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}

func TestMessengerAndInstagramRefuseALocationBeforeSending(t *testing.T) {
	for _, source := range metaSources {
		t.Run(source.network, func(t *testing.T) {
			runtime, _ := openMetaRuntime(t, source.network)
			accountID, portalID := "100000000021", "200000000021"
			linkMetaLogin(t, runtime, source, accountID)
			createPortalRoom(t, runtime, accountID, portalID)
			chat := chatRef{Network: source.network, AccountID: accountID, ConversationID: portalID}
			sent := callSend[sendAttachmentResponse](t, runtime, "sendAttachment", sendRequest(runtime, chat, map[string]any{
				"commandId": "place-meta", "location": map[string]any{"latitudeE6": 3139000, "longitudeE6": 101686900},
			}))
			if sent.Outcome != "refused" || sent.Record != nil {
				t.Fatalf("%s took a location: %+v", source.network, sent)
			}
			var commands int
			if err := runtime.db.QueryRow(`SELECT count(*) FROM local_send_outbox`).Scan(&commands); err != nil || commands != 0 {
				t.Fatalf("a refused location left %d commands, %v", commands, err)
			}
		})
	}
}

func TestSendRecordNamesWhatAProvisionalAttachmentSendCarries(t *testing.T) {
	command := localmatrix.SendCommand{
		Network: "whatsapp", AccountID: "60123456811", PortalID: "conversation", CommandID: "command-attachment",
		Text: "caption", Attachment: &localmatrix.SendAttachment{Kind: "file", Name: "notes.txt", Mime: "text/plain", Size: 12},
	}
	record := localmatrix.SendOutboxRecord{Command: command, SourceTransactionID: "raw", EventID: "$event", Sequence: 1, CreatedAt: "2026-10-16T00:00:00Z", Status: localmatrix.SendQueued}
	provisional := nativeSendRecord(localmatrix.SendView{Record: record, Disposition: "provisional"})
	if provisional.Attachment == nil || provisional.Attachment.Kind != "file" || provisional.Attachment.Name == nil || *provisional.Attachment.Name != "notes.txt" ||
		provisional.Text == nil || *provisional.Text != "caption" {
		t.Fatalf("provisional file send = %+v", provisional)
	}
	command.Attachment = &localmatrix.SendAttachment{Kind: "location", LatitudeE6: 1_000_000, LongitudeE6: -2_000_000}
	record.Command = command
	place := nativeSendRecord(localmatrix.SendView{Record: record, Disposition: "provisional"})
	if place.Attachment == nil || place.Attachment.Kind != "location" || place.Attachment.Name != nil {
		t.Fatalf("provisional location send = %+v", place)
	}
	canonical := nativeSendRecord(localmatrix.SendView{Record: record, Disposition: "canonical", Message: &localmatrix.LocalMessage{}})
	if canonical.Attachment != nil || canonical.Text != nil {
		t.Fatalf("the echoed send kept its attachment: %+v", canonical)
	}
	if nativeFileNameMaxLength != localmatrix.MaxMediaNameUnits {
		t.Fatalf("contract file name bound %d differs from the read model's %d", nativeFileNameMaxLength, localmatrix.MaxMediaNameUnits)
	}
}

func TestAttachmentSendLogKeepsOnlyKindAndOutcome(t *testing.T) {
	var out bytes.Buffer
	log := devicesync.JSONLog(&out)
	secret := "Q3 salary review.pdf"
	record := nativeSendRecord(localmatrix.SendView{Disposition: "provisional", Record: localmatrix.SendOutboxRecord{
		Command: localmatrix.SendCommand{Network: "whatsapp", AccountID: "a", PortalID: "p", CommandID: "c", Text: "see " + secret,
			Attachment: &localmatrix.SendAttachment{Kind: "file", Name: secret, Size: 1}},
		Status: localmatrix.SendSourceConfirmed, CreatedAt: "2026-10-16T00:00:00Z",
	}})
	logSend(log, "file", sendMessageResponse{Outcome: "saved", Record: &record}, nil, time.Now())
	logSend(log, "location", sendMessageResponse{Outcome: "refused"}, nil, time.Now())
	logSend(log, "image", sendMessageResponse{}, errors.New("failed to read "+secret), time.Now())
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 || strings.Contains(out.String(), "salary") || strings.Contains(out.String(), "Q3") {
		t.Fatalf("send log = %q", out.String())
	}
	for index, want := range []string{`"kind":"file"`, `"status":"source_confirmed"`, `"status":"refused"`, `"status":"error"`} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log lacks %s (%d): %s", want, index, out.String())
		}
	}
	for _, field := range []string{`"event":"send.attachment"`, `"durationMs"`} {
		if strings.Count(out.String(), field) != 3 {
			t.Errorf("log lacks %s on every line: %s", field, out.String())
		}
	}
}

func TestFormatE6WritesDegreesWithSixDecimals(t *testing.T) {
	for value, want := range map[int64]string{3139000: "3.139000", -101686900: "-101.686900", 0: "0.000000", -5: "-0.000005", 90000000: "90.000000"} {
		if got := formatE6(value); got != want {
			t.Errorf("formatE6(%d) = %s, want %s", value, got, want)
		}
	}
}
