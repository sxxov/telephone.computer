package upgrade_test

import (
	"bytes"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay"
	"telephone.computer/shared/canon"
)

// user is the account the fake's phone pairs the core to.
const user = "15550000001"

// disappearAfter is the timer a fixture's chat disappears its messages after, WhatsApp's seven days. No recording
// holds a chat with a timer, so the fixture gives one to a chat of the recorded history.
const disappearAfter = 7 * 24 * time.Hour

// quotedVoiceSeconds is how long the voice note a fixture's reply quotes is. No recording holds a reply to media, so
// the fixture's phone sends a recorded reply again quoting a voice note: its quoted copy is media, which the core
// stores as Matrix content in upstream's encoding, the same as a part's own media.
const quotedVoiceSeconds = 7

// voiceNoteReplyID is the id the phone sends its reply quoting a voice note under: in WhatsApp's form, and one no
// recording uses.
const voiceNoteReplyID types.MessageID = "3EB0F1C5A0D2B7E4C9D85E1A6F3B2C0D"

// writeFixtureFolder writes a fixture to folder at the pins this checkout builds: the data directory a core leaves
// once a phone has linked it and served it what the reviewed recordings hold, then the goldens of what a copy of it
// answers, written together, so a golden is never of other bytes than the fixture's.
func writeFixtureFolder(t *testing.T, folder string) {
	data := t.TempDir()
	replayIntoCore(t, data)
	for _, name := range storedFiles {
		copyFile(t, filepath.Join(data, name), filepath.Join(folder, storedFolder, name))
	}
	api, network := readStoredRows(t, copyStoredFiles(t, filepath.Join(folder, storedFolder)))
	for golden, lines := range map[string][]string{apiGolden: api, networkGolden: network} {
		if err := os.WriteFile(filepath.Join(folder, golden), []byte(strings.Join(lines, "\n")+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// replayIntoCore links a core over data to a phone that serves the stored kinds of row the core reads, then closes
// it. The phone is the phone-sends case's account. It serves the pairing-history case's recent history as its own,
// where one chat holds its newest message unread and another has a disappearing timer, then its own sends from
// phone-sends: texts, replies carrying their target's quoted copy, a reaction it takes back, and one reply more quoting
// a voice note. The app then sends a photo, a voice note and a document to the account's own chat. It runs in a bubble
// of its own, so the hour it waits for the history download and the backfill queue passes at once.
func replayIntoCore(t *testing.T, data string) {
	synctest.Test(t, func(t *testing.T) {
		sends := phone.ReadRecordedCase(t, "phone-sends")
		notice, chunk := phone.FindRecentHistory(t, phone.ReadRecordedCase(t, "pairing-history"))
		account := phone.FindRecordedCompanion(t, sends)
		server := phone.New(t)
		handset := server.AddPhoneWithLID(user, account)
		network := whatsapp.New()
		c := launch.StartCore(t, network, server, data)
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		synctest.Wait()
		companion := handset.FindCompanion()
		if err := server.ShareAppStateKey(companion); err != nil {
			t.Fatal(err)
		}
		kept, err := server.KeepMediaHistory(deriveHistory(t, chunk),
			notice.Message.GetProtocolMessage().GetHistorySyncNotification())
		if err != nil {
			t.Fatal(err)
		}
		// The player serves a phone's message only from the account it links, and the two cases were recorded on
		// different accounts.
		readdressed := *notice
		readdressed.Info.Chat, readdressed.Info.Sender = account.ToNonAD(), account.ToNonAD()
		if err := server.ServeHistoryNotification(companion, &readdressed, kept); err != nil {
			t.Fatal(err)
		}
		// Long enough for the history download and the backfill queue's batches.
		time.Sleep(time.Hour)
		synctest.Wait()
		messages := findPhoneMessages(sends)
		for _, message := range append(messages, deriveVoiceNoteReply(t, messages)) {
			if err := server.ServePhoneMessage(companion, message); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
		}
		ownChat := canon.FormatChatKey(network.Connector.GetName().NetworkID, user,
			string(waid.MakePortalID(account.ToNonAD())))
		sendAttachments(t, c.Services.Chat, ownChat)
	})
}

// deriveHistory returns chunk with the newest message of its first dated chat that ends on a message received unread,
// as the phone counts it, and its first other dated chat with a disappearing timer, set when its newest message was.
func deriveHistory(t *testing.T, chunk *waHistorySync.HistorySync) *waHistorySync.HistorySync {
	derived := proto.CloneOf(chunk)
	var unread, timed bool
	for _, conv := range derived.GetConversations() {
		if conv.GetConversationTimestamp() == 0 {
			continue
		}
		newest := conv.GetMessages()[0].GetMessage()
		switch {
		case !unread && newest.GetMessageStubType() == 0 && !newest.GetKey().GetFromMe():
			conv.UnreadCount = proto.Uint32(1)
			unread = true
		case !timed:
			conv.EphemeralExpiration = proto.Uint32(uint32(disappearAfter.Seconds()))
			conv.EphemeralSettingTimestamp = proto.Int64(int64(conv.GetConversationTimestamp()))
			timed = true
		}
	}
	if !unread || !timed {
		t.Fatal("the recent history has no dated chat ending on a received message, or no other dated chat")
	}
	return derived
}

// findPhoneMessages returns the messages the phone sent in a case, in its order.
func findPhoneMessages(entries []replay.RecordingEntry) []*events.Message {
	var messages []*events.Message
	for _, entry := range entries {
		if message, ok := entry.Decoded.(*events.Message); ok {
			messages = append(messages, message)
		}
	}
	return messages
}

// deriveVoiceNoteReply returns the first of messages that replies, sent again a minute after the last of them under
// an id of its own, quoting a voice note in place of its target's copy.
func deriveVoiceNoteReply(t *testing.T, messages []*events.Message) *events.Message {
	quotes := func(message *events.Message) bool {
		return message.RawMessage.GetDeviceSentMessage().GetMessage().GetExtendedTextMessage().GetContextInfo().
			GetQuotedMessage() != nil
	}
	i := slices.IndexFunc(messages, quotes)
	if i < 0 {
		t.Fatal("phone-sends holds no reply")
	}
	reply := *messages[i]
	reply.Info.ID = voiceNoteReplyID
	reply.Info.Timestamp = messages[len(messages)-1].Info.Timestamp.Add(time.Minute)
	raw := proto.CloneOf(reply.RawMessage)
	raw.GetDeviceSentMessage().GetMessage().GetExtendedTextMessage().GetContextInfo().QuotedMessage = &waE2E.Message{
		AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(quotedVoiceSeconds),
			Mimetype: proto.String("audio/ogg; codecs=opus")}}
	reply.RawMessage = raw
	reply.Message = raw.GetDeviceSentMessage().GetMessage()
	return &reply
}

// sendAttachments has the app send a photo, a voice note and a document to chat, each made here, since no recording
// keeps a file's bytes, and waits for each to go.
func sendAttachments(t *testing.T, chat corev1.ChatService, key string) {
	var photo bytes.Buffer
	if err := jpeg.Encode(&photo, image.NewGray(image.Rect(0, 0, 8, 8)), nil); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	for _, file := range []struct {
		send    *corev1.SendAttachmentRequest
		content []byte
	}{
		{&corev1.SendAttachmentRequest{Kind: corev1.AttachmentKind_ATTACHMENT_KIND_IMAGE, FileName: "photo.jpg",
			MimeType: "image/jpeg"}, photo.Bytes()},
		{&corev1.SendAttachmentRequest{Kind: corev1.AttachmentKind_ATTACHMENT_KIND_VOICE, FileName: "voice.ogg",
			MimeType: "audio/ogg; codecs=opus"}, make([]byte, 2048)},
		{&corev1.SendAttachmentRequest{Kind: corev1.AttachmentKind_ATTACHMENT_KIND_FILE, FileName: "notes.pdf",
			MimeType: "application/pdf"}, make([]byte, 2048)},
	} {
		file.send.ChatKey, file.send.Path = key, filepath.Join(dir, file.send.GetFileName())
		if err := os.WriteFile(file.send.GetPath(), file.content, 0o600); err != nil {
			t.Fatal(err)
		}
		sent, err := chat.SendAttachment(t.Context(), file.send)
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("the %s was not queued: %v, %v", file.send.GetKind(), sent, err)
		}
		synctest.Wait()
	}
}
