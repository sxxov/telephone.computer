package replay

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"go.mau.fi/whatsmeow/util/gcmutil"
	"google.golang.org/protobuf/proto"
)

// secretStore is whatsmeow's message-secret store in memory, keyed as its SQL store keys it, without the LID map.
type secretStore map[[3]string]storedSecret

type storedSecret struct {
	secret []byte
	sender types.JID
}

func formatSecretKey(chat, sender types.JID, id types.MessageID) [3]string {
	return [3]string{chat.ToNonAD().String(), sender.ToNonAD().String(), id}
}

func (s secretStore) PutMessageSecrets(ctx context.Context, inserts []store.MessageSecretInsert) error {
	for _, insert := range inserts {
		_ = s.PutMessageSecret(ctx, insert.Chat, insert.Sender, insert.ID, insert.Secret)
	}
	return nil
}

func (s secretStore) PutMessageSecret(_ context.Context, chat, sender types.JID, id types.MessageID, secret []byte) error {
	s[formatSecretKey(chat, sender, id)] = storedSecret{secret, sender.ToNonAD()}
	return nil
}

func (s secretStore) GetMessageSecret(_ context.Context, chat, sender types.JID, id types.MessageID) ([]byte, types.JID, error) {
	found := s[formatSecretKey(chat, sender, id)]
	return found.secret, found.sender, nil
}

// newClient returns a whatsmeow client, never connected, logged in as own, whose store holds the secret of original.
func newClient(own types.JID, original *events.Message) *whatsmeow.Client {
	secrets := secretStore{}
	if original != nil {
		_ = secrets.PutMessageSecret(context.Background(), original.Info.Chat, original.Info.Sender, original.Info.ID,
			original.Message.GetMessageContextInfo().GetMessageSecret())
	}
	pn := types.NewJID("60100000001", types.DefaultUserServer)
	return whatsmeow.NewClient(&store.Device{ID: &pn, LID: own, MsgSecrets: secrets}, nil)
}

var (
	ownLID    = types.NewJID("210000000000001", types.HiddenUserServer)
	peerLID   = types.NewJID("210000000000002", types.HiddenUserServer)
	memberLID = types.NewJID("210000000000003", types.HiddenUserServer)
	groupJID  = types.NewJID("120363000000000004", types.GroupServer)
	realIV    = []byte("twelve bytes")
)

// makeOriginalMessage returns a message with its secret, as whatsmeow dispatches one: the edit, reaction or comment
// that follows is sealed under that secret.
func makeOriginalMessage(chat, sender types.JID, fromMe bool) *events.Message {
	return &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsFromMe: fromMe, IsGroup: chat == groupJID},
			ID:            "3EB0A1B2C3D4E5F6A7B8",
		},
		Message: &waE2E.Message{
			Conversation:       proto.String("the words before the edit, 60123456789"),
			MessageContextInfo: &waE2E.MessageContextInfo{MessageSecret: []byte("the original message's real secret")},
		},
	}
}

// makeChangeKey returns the key of a message as a change to it names it.
func makeChangeKey(original *events.Message) *waCommon.MessageKey {
	key := &waCommon.MessageKey{
		RemoteJID: proto.String(original.Info.Chat.String()), FromMe: proto.Bool(original.Info.IsFromMe),
		ID: proto.String(original.Info.ID),
	}
	if original.Info.IsGroup {
		key.Participant = proto.String(original.Info.Sender.ToNonAD().String())
	}
	return key
}

// plantEveryField returns a message with every field planted, as the exhaustive scrub test plants one.
func plantEveryField() *waE2E.Message {
	content := &waE2E.Message{}
	newPlanter(shapeText, fillDepth).plantMessage(content.ProtoReflect(), 0)
	return content
}

// encryptPhoneEdit returns the account's phone editing its own message to content: whatsmeow has no exported seal for
// an edit, so this test seals it under whatsmeow's exported key derivation, which its own DecryptSecretEncryptedMessage
// opens. The phone's edit arrives inside its deviceSentMessage too.
func encryptPhoneEdit(t *testing.T, original *events.Message, content *waE2E.Message) *events.Message {
	plaintext, err := proto.Marshal(content)
	if err != nil {
		t.Fatal(err)
	}
	key, data := whatsmeow.GenerateMsgSecretKey(whatsmeow.EncSecretMessageEdit, original.Info.Sender, original.Info.ID,
		original.Info.Sender, original.Message.GetMessageContextInfo().GetMessageSecret())
	sealed, err := gcmutil.Encrypt(key, realIV, plaintext, data)
	if err != nil {
		t.Fatal(err)
	}
	edit := func() *waE2E.Message {
		return &waE2E.Message{SecretEncryptedMessage: &waE2E.SecretEncryptedMessage{
			TargetMessageKey: makeChangeKey(original), EncPayload: sealed, EncIV: realIV,
			SecretEncType: waE2E.SecretEncryptedMessage_MESSAGE_EDIT.Enum(),
		}}
	}
	return &events.Message{
		Info:    types.MessageInfo{MessageSource: original.Info.MessageSource, ID: "3EB0F6E5D4C3B2A1F0E9"},
		Message: edit(),
		RawMessage: &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{
			DestinationJID: proto.String(original.Info.Chat.String()), Message: edit(),
		}},
	}
}

// encryptMemberChange returns another member of the group changing original, sealed by whatsmeow's own EncryptReaction
// or EncryptComment as that member's client.
func encryptMemberChange(t *testing.T, original *events.Message, change func(*whatsmeow.Client) *waE2E.Message) *events.Message {
	return &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: original.Info.Chat, Sender: memberLID, IsGroup: true},
			ID:            "3EB0C0FFEE0000000001",
		},
		Message: change(newClient(memberLID, original)),
	}
}

// opened is what a client holding the scrubbed original's secret makes of the scrubbed change, by whatsmeow's own
// decryption.
type opener func(ctx context.Context, client *whatsmeow.Client, change *events.Message) (proto.Message, error)

func openEdit(ctx context.Context, client *whatsmeow.Client, change *events.Message) (proto.Message, error) {
	return client.DecryptSecretEncryptedMessage(ctx, change)
}

func openReaction(ctx context.Context, client *whatsmeow.Client, change *events.Message) (proto.Message, error) {
	return client.DecryptReaction(ctx, change)
}

func openComment(ctx context.Context, client *whatsmeow.Client, change *events.Message) (proto.Message, error) {
	return client.DecryptComment(ctx, change)
}

// An edit from a phone, another member's encrypted reaction and a comment carry their content sealed under their
// original's message secret. The scrubber opens each one, scrubs the content as it scrubs any message, and seals it
// again under the synthetic secret it wrote in the original's messageSecret: a client holding the scrubbed original
// opens the scrubbed change with whatsmeow's own decryption, and finds the content scrubbed. Neither the real secret
// nor the real ciphertext survives.
func TestASealedPayloadIsScrubbedAndSealedAgainUnderItsSyntheticSecret(t *testing.T) {
	t.Parallel()
	for _, c := range listSealedChanges() {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			change, content := c.change(t, c.original)
			scrubber := NewScrubber(testKey, testBase)
			original := scrubber.Scrub(c.original).(*events.Message)
			scrubbed := scrubber.Scrub(change).(*events.Message)

			got, err := c.open(t.Context(), newClient(ownLID, original), scrubbed)
			if err != nil {
				t.Fatalf("whatsmeow does not open the scrubbed change under the scrubbed original's secret: %v", err)
			}
			want := NewScrubber(testKey, testBase).Scrub(content).(proto.Message)
			if !proto.Equal(got, want) {
				t.Errorf("the opened content is not the content scrubbed")
			}
			if sealed := scrubber.Report()[string(sealedAgain)+" "+sealedPayloadPath]; sealed != c.slots {
				t.Errorf("the report counts %d payloads sealed again, want %d", sealed, c.slots)
			}
			if survivors := listSurvivingSecrets(t, c.original, change); len(survivors) > 0 {
				t.Errorf("a real secret or ciphertext survived: %q", survivors)
			}
		})
	}
}

// listSurvivingSecrets returns the runs of the original's real secret and the change's real ciphertext that a scrub of
// both leaves.
func listSurvivingSecrets(t *testing.T, original, change *events.Message) []string {
	out, err := scrubAll(NewScrubber(testKey, testBase), []any{original, change})
	if err != nil {
		t.Fatal(err)
	}
	unscrubbed := [][]byte{original.Message.GetMessageContextInfo().GetMessageSecret()}
	for _, slot := range findSealedSlots(change) {
		unscrubbed = append(unscrubbed, *slot.payload)
	}
	return findSurvivingSecrets(unscrubbed, listTokens(out))
}

// sealedChange is one kind of change that seals its content: how it is made from its original, and how whatsmeow
// opens it.
type sealedChange struct {
	name     string
	original *events.Message
	change   func(*testing.T, *events.Message) (*events.Message, proto.Message)
	open     opener
	slots    int
}

func listSealedChanges() []sealedChange {
	return []sealedChange{
		{
			name:     "a phone's edit of its own message",
			original: makeOriginalMessage(peerLID, ownLID, true),
			change: func(t *testing.T, original *events.Message) (*events.Message, proto.Message) {
				content := plantEveryField()
				return encryptPhoneEdit(t, original, content), content
			},
			open:  openEdit,
			slots: 2,
		},
		{
			name:     "another member's encrypted reaction",
			original: makeOriginalMessage(groupJID, peerLID, false),
			change: func(t *testing.T, original *events.Message) (*events.Message, proto.Message) {
				reaction := &waE2E.ReactionMessage{Key: makeChangeKey(original), Text: proto.String("👍"),
					SenderTimestampMS: proto.Int64(1_772_400_000_000)}
				content := &waE2E.ReactionMessage{Text: reaction.Text, SenderTimestampMS: reaction.SenderTimestampMS}
				return encryptMemberChange(t, original, func(client *whatsmeow.Client) *waE2E.Message {
					encrypted, err := client.EncryptReaction(t.Context(), &original.Info, reaction)
					if err != nil {
						t.Fatal(err)
					}
					return &waE2E.Message{EncReactionMessage: encrypted}
				}), content
			},
			open:  openReaction,
			slots: 1,
		},
		{
			name:     "another member's comment",
			original: makeOriginalMessage(groupJID, peerLID, false),
			change: func(t *testing.T, original *events.Message) (*events.Message, proto.Message) {
				content := plantEveryField()
				return encryptMemberChange(t, original, func(client *whatsmeow.Client) *waE2E.Message {
					encrypted, err := client.EncryptComment(t.Context(), &original.Info, proto.CloneOf(content))
					if err != nil {
						t.Fatal(err)
					}
					return encrypted
				}), content
			},
			open:  openComment,
			slots: 1,
		},
	}
}

// A payload whose key names an original sender whatsmeow takes for none (a group member on no user server) opens for
// the scrubber, under the sender its secret came from, but no client opens it, so it stays keyed bytes and is not
// counted as sealed again.
func TestASealedPayloadWhoseOriginalSenderWhatsmeowRefusesStaysKeyedBytes(t *testing.T) {
	t.Parallel()
	original := makeOriginalMessage(groupJID, types.NewJID("13135550002", types.BotServer), false)
	reaction := &waE2E.ReactionMessage{Key: makeChangeKey(original), Text: proto.String("👍")}
	change := encryptMemberChange(t, original, func(client *whatsmeow.Client) *waE2E.Message {
		encrypted, err := client.EncryptReaction(t.Context(), &original.Info, reaction)
		if err != nil {
			t.Fatal(err)
		}
		return &waE2E.Message{EncReactionMessage: encrypted}
	})
	scrubber := NewScrubber(testKey, testBase)
	scrubber.Scrub(original)
	scrubbed := scrubber.Scrub(change).(*events.Message)
	if sealed := scrubber.Report()[string(sealedAgain)+" "+sealedPayloadPath]; sealed != 0 {
		t.Errorf("the report counts %d payloads sealed again, want none", sealed)
	}
	if got, want := scrubbed.Message.GetEncReactionMessage().GetEncPayload(),
		scrubber.mapSecretBytes(change.Message.GetEncReactionMessage().GetEncPayload()); !reflect.DeepEqual(got, want) {
		t.Error("the payload is not keyed bytes of itself")
	}
}

// The same key and input give the same bytes, a sealed payload's too: its nonce is mapped, never drawn.
func TestASealedPayloadScrubsTheSameEveryTime(t *testing.T) {
	t.Parallel()
	original := makeOriginalMessage(peerLID, ownLID, true)
	edit := encryptPhoneEdit(t, original, &waE2E.Message{Conversation: proto.String("the words after the edit")})
	first, err := scrubAll(NewScrubber(testKey, testBase), []any{original, edit})
	if err != nil {
		t.Fatal(err)
	}
	second, err := scrubAll(NewScrubber(testKey, testBase), []any{original, edit})
	if err != nil {
		t.Fatal(err)
	}
	if first != second {
		t.Error("two scrubs of the same edit under the same key differ")
	}
}

// A payload whose original the scrubber never saw (it came before the recording) cannot be opened: it stays keyed
// bytes, as any secret does, which no client opens, not even under the secret its original would have mapped to.
func TestASealedPayloadWhoseOriginalWasNotSeenStaysKeyedBytes(t *testing.T) {
	t.Parallel()
	original := makeOriginalMessage(peerLID, ownLID, true)
	edit := encryptPhoneEdit(t, original, &waE2E.Message{Conversation: proto.String("the words after the edit")})
	scrubber := NewScrubber(testKey, testBase)
	scrubbed := scrubber.Scrub(edit).(*events.Message)
	if sealed := scrubber.Report()[string(sealedAgain)+" "+sealedPayloadPath]; sealed != 0 {
		t.Errorf("the report counts %d payloads sealed again, want none", sealed)
	}
	wouldBe := NewScrubber(testKey, testBase).Scrub(original).(*events.Message)
	if _, err := openEdit(t.Context(), newClient(ownLID, wouldBe), scrubbed); err == nil {
		t.Error("a payload the scrubber could not open was opened after the scrub")
	}
	if got, want := scrubbed.Message.GetSecretEncryptedMessage().GetEncPayload(),
		scrubber.mapSecretBytes(edit.Message.GetSecretEncryptedMessage().GetEncPayload()); !reflect.DeepEqual(got, want) {
		t.Error("the payload is not keyed bytes of itself")
	}
}

// A poll vote holds hashes of the poll's options, which no longer match once the options are filler, and no case has
// recorded an event's or a poll's edit: each stays keyed bytes, though the scrubber saw the secret that opens it.
func TestAPollVoteAndAnEventsOrAPollsEditStayKeyedBytes(t *testing.T) {
	t.Parallel()
	original := makeOriginalMessage(peerLID, ownLID, true)
	content, err := proto.Marshal(&waE2E.Message{Conversation: proto.String("the words after the edit")})
	if err != nil {
		t.Fatal(err)
	}
	seal := func(useCase whatsmeow.MsgSecretType) []byte {
		key, data := whatsmeow.GenerateMsgSecretKey(useCase, original.Info.Sender, original.Info.ID,
			original.Info.Sender, original.Message.GetMessageContextInfo().GetMessageSecret())
		sealed, err := gcmutil.Encrypt(key, realIV, content, data)
		if err != nil {
			t.Fatal(err)
		}
		return sealed
	}
	edit := func(kind waE2E.SecretEncryptedMessage_SecretEncType, useCase whatsmeow.MsgSecretType) *waE2E.Message {
		return &waE2E.Message{SecretEncryptedMessage: &waE2E.SecretEncryptedMessage{
			TargetMessageKey: makeChangeKey(original), EncPayload: seal(useCase), EncIV: realIV, SecretEncType: kind.Enum(),
		}}
	}
	vote := &waE2E.Message{PollUpdateMessage: &waE2E.PollUpdateMessage{
		PollCreationMessageKey: makeChangeKey(original),
		Vote:                   &waE2E.PollEncValue{EncPayload: seal(whatsmeow.EncSecretPollVote), EncIV: realIV},
	}}
	for name, change := range map[string]*waE2E.Message{
		"a poll vote":   vote,
		"an event edit": edit(waE2E.SecretEncryptedMessage_EVENT_EDIT, whatsmeow.EncSecretEventEdit),
		"a poll's edit": edit(waE2E.SecretEncryptedMessage_POLL_EDIT, whatsmeow.EncSecretPollEdit),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			scrubber := NewScrubber(testKey, testBase)
			scrubber.Scrub(original)
			in := &events.Message{Info: types.MessageInfo{MessageSource: original.Info.MessageSource, ID: "3EB0F6E5D4C3B2A1F0E9"}, Message: change}
			out := scrubber.Scrub(in).(*events.Message).Message
			if sealed := scrubber.Report()[string(sealedAgain)+" "+sealedPayloadPath]; sealed != 0 {
				t.Errorf("the report counts %d payloads sealed again, want none", sealed)
			}
			payload, scrubbed := change.GetSecretEncryptedMessage().GetEncPayload(), out.GetSecretEncryptedMessage().GetEncPayload()
			if change.GetPollUpdateMessage() != nil {
				payload, scrubbed = change.GetPollUpdateMessage().GetVote().GetEncPayload(), out.GetPollUpdateMessage().GetVote().GetEncPayload()
			}
			if !reflect.DeepEqual(scrubbed, scrubber.mapSecretBytes(payload)) {
				t.Error("the payload is not keyed bytes of itself")
			}
		})
	}
}

// The review opens a sealed payload with the secret its original's line carries and checks the content as it checks
// any message: content sealed raw under a scrubbed recording's secret is an anomaly, as it would be anywhere else.
func TestTheReviewChecksWhatASealedPayloadHolds(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	raw := makeOriginalMessage(peerLID, ownLID, true)
	original := scrubber.Scrub(raw).(*events.Message)
	edit := scrubber.Scrub(encryptPhoneEdit(t, raw, &waE2E.Message{Conversation: proto.String("the words after the edit")})).(*events.Message)
	for _, c := range []struct {
		name      string
		content   *waE2E.Message
		anomalies int
	}{
		{name: "the content scrubbed"},
		{name: "the content raw", content: &waE2E.Message{Conversation: proto.String("Meet me at Jalan Ampang")}, anomalies: 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			changed := proto.CloneOf(edit.Message)
			if c.content != nil {
				resealed := encryptPhoneEdit(t, original, c.content)
				changed.SecretEncryptedMessage.EncPayload = resealed.Message.GetSecretEncryptedMessage().GetEncPayload()
				changed.SecretEncryptedMessage.EncIV = realIV
			}
			recording := recordValues(t, original, &events.Message{Info: edit.Info, Message: changed})
			review, err := ReviewRecording(recording, nil)
			if err != nil {
				t.Fatal(err)
			}
			if len(review.Anomalies) != c.anomalies {
				t.Fatalf("anomalies: %q", review.Anomalies)
			}
			for _, anomaly := range review.Anomalies {
				if !strings.HasPrefix(anomaly, "WAWebProtobufsE2E.Message.conversation: ") {
					t.Errorf("anomaly %q is not the sealed content's", anomaly)
				}
			}
		})
	}
}

// recordValues records values as lines, already scrubbed, numbered from 0.
func recordValues(t *testing.T, values ...any) []byte {
	var out []byte
	for seq, value := range values {
		tree, err := encode(reflect.ValueOf(value))
		if err != nil {
			t.Fatal(err)
		}
		line, err := marshalRecordingLine(RecordingLine{Version: RecordingVersion, Seq: seq, Kind: KindEvent, Type: formatTypeTag(value), Value: tree})
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, line...)
	}
	return out
}

// wrapInHistory wraps original in a history sync, as the account's phone sends one.
func wrapInHistory(original *events.Message) *waHistorySync.HistorySync {
	return &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(),
		Conversations: []*waHistorySync.Conversation{{
			ID: proto.String(original.Info.Chat.String()),
			Messages: []*waHistorySync.HistorySyncMsg{{Message: &waWeb.WebMessageInfo{
				Key: makeChangeKey(original), Message: original.Message,
				MessageSecret: original.Message.GetMessageContextInfo().GetMessageSecret(),
			}}},
		}},
	}
}

// wrapInInlineHistory returns the phone's first history notification, with original in the history inline in it.
func wrapInInlineHistory(t *testing.T, original *events.Message) any {
	blob, err := EncodeHistory(wrapInHistory(original))
	if err != nil {
		t.Fatal(err)
	}
	return &events.Message{
		Info: types.MessageInfo{MessageSource: original.Info.MessageSource, ID: "3EB0D1D2D3D4D5D6D7D8"},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type:                    waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION.Enum(),
			HistorySyncNotification: &waE2E.HistorySyncNotification{InitialHistBootstrapInlinePayload: blob},
		}},
	}
}

// readHistorySecret returns the secret of the one message a history holds.
func readHistorySecret(history *waHistorySync.HistorySync) []byte {
	return history.GetConversations()[0].GetMessages()[0].GetMessage().GetMessageSecret()
}

// An edit's original reaches a recording on any of the lines that carry a message secret: as a message, as a message
// the app sent, in a history chunk, or in the history inline in its notification. From each, the scrubber learns the
// secret, and the scrubbed edit opens under the synthetic secret that line's scrubbed messageSecret holds.
func TestAnEditOpensUnderItsOriginalsSecretFromAnyLine(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		line   func(t *testing.T, original *events.Message) any
		secret func(t *testing.T, scrubbed any) []byte
	}{
		{
			name: "a message",
			line: func(_ *testing.T, original *events.Message) any { return original },
			secret: func(_ *testing.T, scrubbed any) []byte {
				return findSealedSecret(scrubbed.(*events.Message).Message)
			},
		},
		{
			name: "a message the app sent",
			line: func(_ *testing.T, original *events.Message) any {
				return &SendResult{To: original.Info.Chat, Message: original.Message,
					Response: whatsmeow.SendResponse{ID: original.Info.ID, Sender: original.Info.Sender}}
			},
			secret: func(_ *testing.T, scrubbed any) []byte { return findSealedSecret(scrubbed.(*SendResult).Message) },
		},
		{
			name: "a history chunk",
			line: func(_ *testing.T, original *events.Message) any {
				return &events.HistorySync{Data: wrapInHistory(original)}
			},
			secret: func(_ *testing.T, scrubbed any) []byte { return readHistorySecret(scrubbed.(*events.HistorySync).Data) },
		},
		{
			name: "the history inline in its notification",
			line: wrapInInlineHistory,
			secret: func(t *testing.T, scrubbed any) []byte {
				blob := scrubbed.(*events.Message).Message.GetProtocolMessage().GetHistorySyncNotification().
					GetInitialHistBootstrapInlinePayload()
				history, err := DecodeHistory(blob)
				if err != nil {
					t.Fatal(err)
				}
				return readHistorySecret(history)
			},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			original := makeOriginalMessage(peerLID, ownLID, true)
			content := &waE2E.Message{Conversation: proto.String("the words after the edit")}
			scrubber := NewScrubber(testKey, testBase)
			line := scrubber.Scrub(c.line(t, original))
			edit := scrubber.Scrub(encryptPhoneEdit(t, original, content)).(*events.Message)

			// The replay client stores the secret from the scrubbed line, under the original's scrubbed key.
			target := edit.Message.GetSecretEncryptedMessage().GetTargetMessageKey()
			stored := &events.Message{
				Info: types.MessageInfo{MessageSource: edit.Info.MessageSource, ID: target.GetID()},
				Message: &waE2E.Message{MessageContextInfo: &waE2E.MessageContextInfo{
					MessageSecret: c.secret(t, line),
				}},
			}
			got, err := openEdit(t.Context(), newClient(ownLID, stored), edit)
			if err != nil {
				t.Fatalf("whatsmeow does not open the scrubbed edit under the line's scrubbed secret: %v", err)
			}
			got.(*waE2E.Message).MessageContextInfo = nil
			if want := NewScrubber(testKey, testBase).Scrub(content).(proto.Message); !proto.Equal(got, want) {
				t.Error("the opened content is not the content scrubbed")
			}
		})
	}
}
