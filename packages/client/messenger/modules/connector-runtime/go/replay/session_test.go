package replay

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strconv"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// The fake session: what a linked companion hears in its first minutes, as
// whatsmeow's own types, with the identifiers, names, words and keys a real
// session carries. It is the input of the recorder's tests; nothing in it
// belongs to anyone.
var (
	ownPN      = types.NewJID("60123456789", types.DefaultUserServer)
	ownLID     = types.NewJID("187654321098765", types.HiddenUserServer)
	alicePN    = types.NewJID("60198765432", types.DefaultUserServer)
	aliceLID   = types.NewJID("123456789012345", types.HiddenUserServer)
	sessionAt  = time.Date(2026, time.November, 3, 9, 30, 0, 0, time.UTC)
	historyAt  = sessionAt.Add(-48 * time.Hour)
	mediaKey   = bytes.Repeat([]byte{0xA7}, 32)
	appKeyData = bytes.Repeat([]byte{0x5C}, 32)
	secret     = bytes.Repeat([]byte{0x3D}, 32)
)

const (
	historyID  = "3EB0F00DFEEDC0FFEE11"
	questionID = "3A1B2C3D4E5F60718293"
	photoID    = "AC1D2B3E4F5061728394A5B6C7D8E9F0"
	pushName   = "Alice Tan"
	question   = "@60123456789 dinner at Rosa's tonight? I booked under Tan, call 0123456789"
	directPath = "/v/t62.7118-24/31415926_271828_n.enc?ccb=11-4&oh=01_Q5AaSECRET&oe=6A1B2C3D&_nc_sid=5e03e0"
	mediaURL   = "https://mmg.whatsapp.net" + directPath + "&mms3=true"
)

// observation is one thing the tap saw, of a line kind.
type observation struct {
	kind  string
	value any
}

func fakeSession(t *testing.T) []observation {
	t.Helper()
	history := &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_INITIAL_BOOTSTRAP.Enum(), ChunkOrder: proto.Uint32(1), Progress: proto.Uint32(40),
		Conversations: []*waHistorySync.Conversation{{
			ID: proto.String(aliceLID.String()), Name: proto.String(pushName), LastMsgTimestamp: proto.Uint64(uint64(historyAt.Unix())),
			Messages: []*waHistorySync.HistorySyncMsg{{Message: &waWeb.WebMessageInfo{
				Key:              &waCommon.MessageKey{RemoteJID: proto.String(aliceLID.String()), FromMe: proto.Bool(true), ID: proto.String(historyID)},
				Message:          &waE2E.Message{Conversation: proto.String("See you at Rosa's, table for two")},
				MessageTimestamp: proto.Uint64(uint64(historyAt.Unix())),
			}}},
		}},
		PhoneNumberToLidMappings: []*waHistorySync.PhoneNumberToLIDMapping{{PnJID: proto.String(alicePN.String()), LidJID: proto.String(aliceLID.String())}},
		Pushnames:                []*waHistorySync.Pushname{{ID: proto.String(aliceLID.String()), Pushname: proto.String(pushName)}},
	}
	return []observation{
		{KindEvent, &events.Connected{}},
		{KindEvent, historyNotification(t, history)},
		{KindHistoryChunk, &events.HistorySync{Data: history}},
		{KindEvent, aliceAsks()},
		{KindEvent, alicePhoto()},
		{KindEvent, ownProtocol(&waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(),
			Key:           ownKey(historyID),
			EditedMessage: &waE2E.Message{Conversation: proto.String("See you at Rosa's, table for three")}})},
		{KindEvent, &events.Message{Info: aliceInfo("3A0000000000000000AA", 40*time.Second), Message: &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{
			Key: ownKey(historyID), Text: proto.String("\U0001F44D"), SenderTimestampMS: proto.Int64(sessionAt.Add(40 * time.Second).UnixMilli()),
		}}}},
		{KindEvent, ownProtocol(&waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: ownKey(historyID)})},
		{KindEvent, receipt(types.ReceiptTypeDelivered, alicePN, questionID)},
		{KindEvent, receipt(types.ReceiptTypeRead, aliceLID, questionID, photoID)},
		{KindEvent, receipt(types.ReceiptTypeReadSelf, ownLID, questionID)},
		{KindEvent, &events.Pin{JID: aliceLID, Timestamp: sessionAt.Add(time.Minute), Action: &waSyncAction.PinAction{Pinned: proto.Bool(true)}}},
		{KindEvent, &events.Archive{JID: alicePN, Timestamp: sessionAt.Add(time.Minute), Action: &waSyncAction.ArchiveChatAction{Archived: proto.Bool(true)}}},
		{KindEvent, &events.Mute{JID: aliceLID, Timestamp: sessionAt.Add(time.Minute),
			Action: &waSyncAction.MuteAction{Muted: proto.Bool(true), MuteEndTimestamp: proto.Int64(sessionAt.Add(8 * time.Hour).UnixMilli())}}},
		{KindEvent, ownProtocol(&waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_APP_STATE_SYNC_KEY_SHARE.Enum(),
			AppStateSyncKeyShare: &waE2E.AppStateSyncKeyShare{Keys: []*waE2E.AppStateSyncKey{{
				KeyID:   &waE2E.AppStateSyncKeyId{KeyID: []byte{0, 0, 0, 7, 1, 2}},
				KeyData: &waE2E.AppStateSyncKeyData{KeyData: appKeyData, Timestamp: proto.Int64(sessionAt.UnixMilli())},
			}}}})},
		{KindEvent, &events.PushName{JID: aliceLID, JIDAlt: alicePN, Message: ptrTo(aliceInfo(questionID, time.Second)), OldPushName: "Alice", NewPushName: pushName}},
		{KindSendResult, &SendResult{To: aliceLID, Message: &waE2E.Message{Conversation: proto.String("Yes, 8 works")},
			Response: whatsmeow.SendResponse{Timestamp: sessionAt.Add(2 * time.Minute), ID: "3EB0A1B2C3D4E5F6A7B8C9", Sender: ownLID, Chat: aliceLID}}},
		{KindSendResult, &SendResult{To: aliceLID, Error: ErrorKind(errors.Join(whatsmeow.ErrServerReturnedError, errors.New("server returned error 429")))}},
		{KindMatrixResult, &MatrixResult{Event: "bridgev2.matrixreaction"}},
	}
}

// historyNotification is the first history sync's notification, its blob
// inline, as the primary sends it at link time.
func historyNotification(t *testing.T, history *waHistorySync.HistorySync) *events.Message {
	t.Helper()
	compressed, err := EncodeHistory(history)
	if err != nil {
		t.Fatal(err)
	}
	return ownProtocol(&waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION.Enum(),
		HistorySyncNotification: &waE2E.HistorySyncNotification{
			SyncType: waE2E.HistorySyncType_INITIAL_BOOTSTRAP.Enum(), ChunkOrder: proto.Uint32(1), Progress: proto.Uint32(40),
			InitialHistBootstrapInlinePayload: compressed, MediaKey: mediaKey, DirectPath: proto.String(directPath),
		}})
}

// aliceInfo is a message from Alice in her chat, addressed by LID, with her
// phone number as the alternative.
func aliceInfo(id string, after time.Duration) types.MessageInfo {
	return types.MessageInfo{
		MessageSource: types.MessageSource{Chat: aliceLID, Sender: aliceLID, SenderAlt: alicePN, AddressingMode: types.AddressingModeLID},
		ID:            id, Type: "text", PushName: pushName, Timestamp: sessionAt.Add(after), Category: "peer",
	}
}

// aliceAsks replies to the user's message from the history, mentioning them.
func aliceAsks() *events.Message {
	return &events.Message{Info: aliceInfo(questionID, 10*time.Second), Message: &waE2E.Message{
		ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(question), ContextInfo: &waE2E.ContextInfo{
			StanzaID: proto.String(historyID), Participant: proto.String(ownLID.String()), MentionedJID: []string{ownPN.String()},
			QuotedMessage: &waE2E.Message{Conversation: proto.String("See you at Rosa's, table for two")},
		}},
		MessageContextInfo: &waE2E.MessageContextInfo{MessageSecret: secret},
	}}
}

func alicePhoto() *events.Message {
	info := aliceInfo(photoID, 20*time.Second)
	info.Type, info.MediaType = "media", "image"
	return &events.Message{Info: info, Message: &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
		URL: proto.String(mediaURL), DirectPath: proto.String(directPath), Mimetype: proto.String("image/jpeg"),
		Caption: proto.String("Rosa's menu"), MediaKey: mediaKey, FileSHA256: bytes.Repeat([]byte{0x11}, 32),
		FileEncSHA256: bytes.Repeat([]byte{0x22}, 32), FileLength: proto.Uint64(48213), Height: proto.Uint32(1280), Width: proto.Uint32(960),
		JPEGThumbnail: []byte("\xff\xd8\xff\xe0 thumbnail of the menu"), MediaKeyTimestamp: proto.Int64(sessionAt.Unix()),
	}}}
}

func ownKey(id string) *waCommon.MessageKey {
	return &waCommon.MessageKey{RemoteJID: proto.String(aliceLID.String()), FromMe: proto.Bool(true), ID: proto.String(id)}
}

// ownProtocol is a protocol message the user's phone sent to its own chat.
func ownProtocol(message *waE2E.ProtocolMessage) *events.Message {
	return &events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: ownPN, Sender: ownPN, IsFromMe: true},
			ID: "3A0000000000000000" + message.GetType().String()[:2], Timestamp: sessionAt.Add(30 * time.Second), Category: "peer"},
		Message: &waE2E.Message{ProtocolMessage: message},
	}
}

func receipt(kind types.ReceiptType, sender types.JID, ids ...string) *events.Receipt {
	return &events.Receipt{
		MessageSource: types.MessageSource{Chat: aliceLID, Sender: sender, IsFromMe: sender == ownLID},
		MessageIDs:    ids, Timestamp: sessionAt.Add(50 * time.Second), Type: kind,
	}
}

// originals are the session's identifiers, names, words and keys: none may
// appear in a recording of it.
func originals() []string {
	found := []string{
		"60123456789", "187654321098765", "60198765432", "123456789012345", "0123456789",
		historyID, questionID, photoID, "F00DFEEDC0FFEE11", "A1B2C3D4E5F6A7B8C9",
		"Alice", "Rosa", "dinner", "tonight", "booked", "table", "three", "menu", "works",
		"31415926", "Q5AaSECRET", "6A1B2C3D", "thumbnail",
		"2026-11", "2026-10", strconv.FormatInt(sessionAt.Unix(), 10), strconv.FormatInt(historyAt.Unix(), 10),
	}
	for _, key := range [][]byte{mediaKey, appKeyData, secret} {
		found = append(found, base64.RawStdEncoding.EncodeToString(key), hex.EncodeToString(key))
	}
	return found
}

func ptrTo[T any](value T) *T { return &value }
