package replay

import (
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"go.mau.fi/whatsmeow/util/gcmutil"
	"go.mau.fi/whatsmeow/util/hkdfutil"
	"google.golang.org/protobuf/proto"
)

// Sealed payloads. An edit from a phone, an encrypted reaction and a comment carry their content encrypted under the
// message secret of the message they change (whatsmeow's msgsecret.go), which its own line carried earlier. The
// walker opens each one with that secret, walks the content as the message it is, and seals the walked content again
// under what its leaves made of the secret. For the scrubber that is the keyed bytes it wrote in the original's
// messageSecret, so the synthetic secret is that field's value, and a replay opens the payload as whatsmeow does. For
// the review it is the secret itself, so the review checks what the payload holds. A payload the walker cannot open
// (its original came before the recording, its secret does not open it) stays keyed bytes, which no replay opens.

// secretBook holds the message secrets a walk has seen, by message id: whatsmeow keys its own store by chat, sender
// and id, and the walker keys by the id alone, which is random, so it need not resolve a LID to a phone number. The
// scrubber's book holds real secrets in memory for the recording's life, as whatsmeow's store holds them on disk; it
// is never written.
type secretBook map[types.MessageID]bookEntry

// bookEntry is one message's secret and the sender it came from, which whatsmeow also tries when the sender the
// payload's key names does not open it.
type bookEntry struct {
	secret []byte
	sender types.JID
}

// ivSize is the GCM nonce a sealed payload carries. Any other length is no payload whatsmeow opens.
const ivSize = 12

// sealedPayloadPath is where the report counts the payloads sealed again: the walk of their content counts the rest.
var sealedPayloadPath = fieldPath(&waE2E.SecretEncryptedMessage{}, "encPayload")

// editUseCases is whatsmeow's DecryptSecretEncryptedMessage's choice of use case by the payload's type.
var editUseCases = map[waE2E.SecretEncryptedMessage_SecretEncType]whatsmeow.MsgSecretType{
	waE2E.SecretEncryptedMessage_EVENT_EDIT:      whatsmeow.EncSecretEventEdit,
	waE2E.SecretEncryptedMessage_POLL_EDIT:       whatsmeow.EncSecretPollEdit,
	waE2E.SecretEncryptedMessage_POLL_ADD_OPTION: whatsmeow.EncSecretPollEdit,
	waE2E.SecretEncryptedMessage_MESSAGE_EDIT:    whatsmeow.EncSecretMessageEdit,
}

// learn adds the secrets a recorded value carries: a message's own, a sent message's, each history message's.
func (b secretBook) learn(value any) {
	switch value := value.(type) {
	case *events.Message:
		if value != nil {
			b.add(value.Info.ID, value.Info.Sender, messageSecret(value.RawMessage, value.Message))
		}
	case *SendResult:
		if value != nil {
			b.add(value.Response.ID, value.Response.Sender, messageSecret(value.Message))
		}
	case *events.HistorySync:
		if value != nil {
			b.learnHistory(value.Data)
		}
	}
}

// learnHistory adds each history message's secret, its sender as whatsmeow's storeHistoricalMessageSecrets finds it:
// the account's own message's sender is left to the payload's key, which names it.
func (b secretBook) learnHistory(history *waHistorySync.HistorySync) {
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

func (b secretBook) add(id types.MessageID, sender types.JID, secret []byte) {
	if id != "" && len(secret) > 0 {
		b[id] = bookEntry{secret: secret, sender: sender}
	}
}

// messageSecret is the first secret the messages carry: whatsmeow stores the one on the message as it arrived.
func messageSecret(messages ...*waE2E.Message) []byte {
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

// sealedSlots are the sealed payloads of an event, in its message as dispatched and as it arrived (a phone's own
// message inside its deviceSentMessage). A poll vote is not one: its content is hashes of the poll's options, which
// the scrub of the options' text would not match.
func sealedSlots(event *events.Message) []sealedSlot {
	var slots []sealedSlot
	for _, message := range []*waE2E.Message{
		event.Message, event.RawMessage, event.RawMessage.GetDeviceSentMessage().GetMessage(),
	} {
		if edit := message.GetSecretEncryptedMessage(); edit != nil {
			if useCase, ok := editUseCases[edit.GetSecretEncType()]; ok {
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

// sealed opens each sealed payload of in with the book, walks its content, and seals the walked content into out's
// payload, under the key whatsmeow derives for out's own ids and JIDs from the secret the leaves made of in's.
func (w walker) sealed(in, out *events.Message, depth int) {
	from, to := sealedSlots(in), sealedSlots(out)
	if len(from) != len(to) {
		return
	}
	for i, slot := range from {
		entry, content, ok := w.book.open(in, slot)
		if !ok || len(to[i].iv) != ivSize {
			continue
		}
		w.message(content.ProtoReflect(), depth+1)
		plaintext, err := proto.Marshal(content)
		if err != nil {
			continue
		}
		key := secretKey(to[i].useCase, out.Info.Sender, to[i].target.GetID(), originalSender(out, to[i].target),
			w.leaf.secret(entry.secret))
		if sealed, err := gcmutil.Encrypt(key, to[i].iv, plaintext, nil); err == nil {
			*to[i].payload = sealed
			w.leaf.sealed(sealedPayloadPath)
		}
	}
}

// open decrypts a payload as whatsmeow's decryptMsgSecret does: under the sender its key names, then the sender the
// secret came from.
func (b secretBook) open(event *events.Message, slot sealedSlot) (bookEntry, proto.Message, bool) {
	entry, ok := b[slot.target.GetID()]
	if !ok || len(slot.iv) != ivSize {
		return bookEntry{}, nil, false
	}
	for _, sender := range []types.JID{originalSender(event, slot.target), entry.sender} {
		if sender.IsEmpty() {
			continue
		}
		key := secretKey(slot.useCase, event.Info.Sender, slot.target.GetID(), sender, entry.secret)
		plaintext, err := gcmutil.Decrypt(key, slot.iv, *slot.payload, nil)
		if err == nil && proto.Unmarshal(plaintext, slot.content) == nil {
			return entry, slot.content, true
		}
	}
	return bookEntry{}, nil, false
}

// oneToOneServers are the servers of a one-to-one chat, whose payload keys name the original's sender as the chat.
var oneToOneServers = map[string]bool{types.DefaultUserServer: true, types.HiddenUserServer: true}

// originalSender is who sent the message a payload changes, as whatsmeow's getOrigSenderFromKey reads it from the
// payload's key: the event's sender when the key is the account's own, the chat in a one-to-one chat, else the key's
// participant. A JID that does not parse is empty.
func originalSender(event *events.Message, key *waCommon.MessageKey) types.JID {
	if key.GetFromMe() {
		return event.Info.Sender
	}
	from := key.GetParticipant()
	if oneToOneServers[event.Info.Chat.Server] {
		from = key.GetRemoteJID()
	}
	sender, err := types.ParseJID(from)
	if err != nil {
		return types.EmptyJID
	}
	return sender
}

// secretKey is whatsmeow's generateMsgSecretKey for the use cases the walker opens, none of which has additional
// data: the HKDF of the original's secret over its id, its sender, the changing message's sender and the use case.
func secretKey(useCase whatsmeow.MsgSecretType, sender types.JID, original types.MessageID, originalSender types.JID,
	secret []byte) []byte {
	info := string(original) + originalSender.ToNonAD().String() + sender.ToNonAD().String() + string(useCase)
	return hkdfutil.SHA256(secret, nil, []byte(info), 32)
}
