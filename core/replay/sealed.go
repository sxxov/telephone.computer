package replay

import (
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"go.mau.fi/whatsmeow/util/gcmutil"
	"google.golang.org/protobuf/proto"
)

// Sealed payloads. An edit from a phone, an encrypted reaction and a comment carry their content encrypted under the
// message secret of the message they change (whatsmeow's msgsecret.go), which its own line carried earlier. The walker
// opens each one with that secret, walks the content as the message it is, and seals the walked content again under
// what its leaves made of the secret. For the scrubber that is the keyed bytes it wrote in the original's
// messageSecret, so the synthetic secret is that field's value, and a replay opens the payload as whatsmeow does.
// For the review it is the secret itself, so the review checks what the payload holds. A payload the walker cannot open
// (its original came before the recording, its secret does not open it) stays keyed bytes, which no replay opens.

// sealedBook holds the message secrets a walk has seen, by message id: whatsmeow keys its own store by chat, sender
// and id, and the walker keys by the id alone, which is random, so it need not resolve a LID to a phone number. The
// scrubber's book holds real secrets in memory for the recording's life, as whatsmeow's store holds them on disk; it
// is never written.
type sealedBook map[types.MessageID]bookEntry

// bookEntry is one message's secret and the sender it came from, which whatsmeow also tries when the sender the
// payload's key names does not open it.
type bookEntry struct {
	secret []byte
	sender types.JID
}

// ivSize is the GCM nonce a sealed payload carries. Any other length is no payload whatsmeow opens.
const ivSize = 12

// sealedPayloadPath is where the report counts the payloads sealed again: the walk of their content counts the rest.
var sealedPayloadPath = formatFieldPath(&waE2E.SecretEncryptedMessage{}, "encPayload")

// openedEdit is the one type of edit the walker opens, a message's: whatsmeow names its use case. An event's or a
// poll's edit stays keyed bytes until a case records one.
const openedEdit = waE2E.SecretEncryptedMessage_MESSAGE_EDIT

// learn adds the secrets a recorded value carries: a message's own, a sent message's, each history message's.
func (b sealedBook) learn(value any) {
	switch value := value.(type) {
	case *events.Message:
		if value != nil {
			b.add(value.Info.ID, value.Info.Sender, findSealedSecret(value.RawMessage, value.Message))
		}
	case *SendResult:
		if value != nil {
			b.add(value.Response.ID, value.Response.Sender, findSealedSecret(value.Message))
		}
	case *events.HistorySync:
		if value != nil {
			b.learnHistory(value.Data)
		}
	}
}

// learnHistory adds each history message's secret, its sender as whatsmeow's storeHistoricalMessageSecrets finds it:
// the account's own message's sender is left to the payload's key, which names it.
func (b sealedBook) learnHistory(history *waHistorySync.HistorySync) {
	for _, conversation := range history.GetConversations() {
		for _, message := range conversation.GetMessages() {
			key := message.GetMessage().GetKey()
			from := conversation.GetID()
			if key.GetParticipant() != "" {
				from = key.GetParticipant()
			}
			sender, err := types.ParseJID(from)
			if err != nil || key.GetFromMe() {
				sender = types.EmptyJID
			}
			b.add(key.GetID(), sender, message.GetMessage().GetMessageSecret())
		}
	}
}

func (b sealedBook) add(id types.MessageID, sender types.JID, secret []byte) {
	if id != "" && len(secret) > 0 {
		b[id] = bookEntry{secret: secret, sender: sender}
	}
}

// findSealedSecret returns the first secret the messages carry: whatsmeow stores the one on the message as it arrived.
func findSealedSecret(messages ...*waE2E.Message) []byte {
	for _, message := range messages {
		if secret := message.GetMessageContextInfo().GetMessageSecret(); len(secret) > 0 {
			return secret
		}
	}
	return nil
}

// sealedSlot is one sealed payload in a message: its use case, the key of the message it changes, its nonce, where
// its ciphertext sits, and an empty message of its content's type.
type sealedSlot struct {
	useCase whatsmeow.MsgSecretType
	target  *waCommon.MessageKey
	iv      []byte
	payload *[]byte
	content proto.Message
}

// findSealedSlots returns the sealed payloads of an event, in its message as dispatched and as it arrived (a phone's
// own message inside its deviceSentMessage). A poll vote is not one: its content is hashes of the poll's options, which
// the scrub of the options' text would not match.
func findSealedSlots(event *events.Message) []sealedSlot {
	var slots []sealedSlot
	for _, message := range []*waE2E.Message{
		event.Message, event.RawMessage, event.RawMessage.GetDeviceSentMessage().GetMessage(),
	} {
		if edit := message.GetSecretEncryptedMessage(); edit.GetSecretEncType() == openedEdit {
			if useCase, err := whatsmeow.SecretEncTypeToMsgSecretType(openedEdit); err == nil {
				slots = append(slots, sealedSlot{useCase, edit.GetTargetMessageKey(), edit.GetEncIV(), &edit.EncPayload, &waE2E.Message{}})
			}
		}
		if reaction := message.GetEncReactionMessage(); reaction != nil {
			slots = append(slots, sealedSlot{whatsmeow.EncSecretReaction, reaction.GetTargetMessageKey(),
				reaction.GetEncIV(), &reaction.EncPayload, &waE2E.ReactionMessage{}})
		}
		if comment := message.GetEncCommentMessage(); comment != nil {
			slots = append(slots, sealedSlot{whatsmeow.EncSecretComment, comment.GetTargetMessageKey(),
				comment.GetEncIV(), &comment.EncPayload, &waE2E.Message{}})
		}
	}
	return slots
}

// walkSealed opens each sealed payload of in with the book, walks its content, and seals the walked content into out's
// payload, under the key whatsmeow derives for out's own ids and JIDs from the secret the leaves made of in's. A
// payload whose key names no original sender whatsmeow accepts stays keyed bytes, since no client opens it.
func (w valueWalk) walkSealed(in, out *events.Message, depth int) {
	from, to := findSealedSlots(in), findSealedSlots(out)
	if len(from) != len(to) {
		return
	}
	for i, slot := range from {
		entry, content, ok := w.book.open(in, slot)
		sender := findSealedSender(out, to[i].target)
		if !ok || len(to[i].iv) != ivSize || sender.IsEmpty() {
			continue
		}
		w.walkMessage(content.ProtoReflect(), depth+1)
		plaintext, err := proto.Marshal(content)
		if err != nil {
			continue
		}
		key, data := whatsmeow.GenerateMsgSecretKey(to[i].useCase, out.Info.Sender, to[i].target.GetID(), sender,
			w.leaf.visitSecret(entry.secret))
		if sealed, err := gcmutil.Encrypt(key, to[i].iv, plaintext, data); err == nil {
			*to[i].payload = sealed
			w.leaf.noteSealed(sealedPayloadPath)
		}
	}
}

// open decrypts a payload as whatsmeow's decryptMsgSecret does: under the sender its key names, then the sender the
// secret came from.
func (b sealedBook) open(event *events.Message, slot sealedSlot) (bookEntry, proto.Message, bool) {
	entry, ok := b[slot.target.GetID()]
	if !ok || len(slot.iv) != ivSize {
		return bookEntry{}, nil, false
	}
	for _, sender := range []types.JID{findSealedSender(event, slot.target), entry.sender} {
		if sender.IsEmpty() {
			continue
		}
		key, data := whatsmeow.GenerateMsgSecretKey(slot.useCase, event.Info.Sender, slot.target.GetID(), sender,
			entry.secret)
		plaintext, err := gcmutil.Decrypt(key, slot.iv, *slot.payload, data)
		if err == nil && proto.Unmarshal(plaintext, slot.content) == nil {
			return entry, slot.content, true
		}
	}
	return bookEntry{}, nil, false
}

// findSealedSender returns who sent the message a payload changes, as whatsmeow reads it from the payload's key; empty
// when whatsmeow finds none, so open tries the sender the secret came from.
func findSealedSender(event *events.Message, key *waCommon.MessageKey) types.JID {
	sender, err := whatsmeow.GetOrigSenderFromKey(event, key)
	if err != nil {
		return types.EmptyJID
	}
	return sender
}
