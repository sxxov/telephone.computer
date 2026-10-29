package mobile

import (
	"bytes"
	"compress/zlib"
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// A synthetic history the fake phone sends as WhatsApp's first sync: the
// conversations and their messages are a pure function of the plan, so a run
// can be repeated and a replay checked. Every chunk is a payload the client
// downloads from the media host and decrypts, as it does a real one.

// historyPlan sizes one history: conversations and messages in all, sent as
// payloads of consecutive conversations.
type historyPlan struct {
	Conversations int   `json:"conversations"`
	Messages      int   `json:"messages"`
	Payloads      int   `json:"payloads"`
	Seed          int64 `json:"seed"`
}

// counts spreads the messages over the conversations unevenly (one to thirteen
// parts each), so some chats are busy and most are not, and sums to plan.Messages.
func (plan historyPlan) counts() []int {
	weights := make([]int, plan.Conversations)
	total := 0
	for index := range weights {
		weights[index] = 1 + (index*7919+int(plan.Seed))%13
		total += weights[index]
	}
	counts := make([]int, plan.Conversations)
	assigned := 0
	for index, weight := range weights {
		counts[index] = plan.Messages * weight / total
		assigned += counts[index]
	}
	for index := 0; assigned < plan.Messages; index, assigned = (index+1)%plan.Conversations, assigned+1 {
		counts[index]++
	}
	return counts
}

// chat is conversation i's address.
func (plan historyPlan) chat(index int) types.JID {
	return types.NewJID(fmt.Sprintf("20100%07d", index), types.HiddenUserServer)
}

// next advances a small xorshift stream: no clock, no global state.
func next(state *uint64) uint64 {
	*state ^= *state << 13
	*state ^= *state >> 7
	*state ^= *state << 17
	return *state
}

var historyWords = strings.Fields("dinner tonight tomorrow meeting invoice train late home work call later thanks sure photo weekend lunch ready soon ticket flight hotel birthday movie game family garden project deadline coffee")

// historyText is one message's body. About one in nine of a peer's messages is
// a question, and the newest message of every fifth chat is one, so a run has
// messages the model will find replyable.
func historyText(state *uint64, question bool) string {
	words := make([]string, 3+int(next(state)%5))
	for index := range words {
		words[index] = historyWords[next(state)%uint64(len(historyWords))]
	}
	text := strings.Join(words, " ")
	if question {
		return "Are we still on for " + text + "?"
	}
	return "Okay, " + text
}

// conversation builds conversation i with its messages newest first, as WhatsApp lists them.
func (plan historyPlan) conversation(index, count int, now time.Time) *waHistorySync.Conversation {
	chat := plan.chat(index)
	state := uint64(plan.Seed)*1_000_003 + uint64(index)*7919 + 88172645463325252
	span := 80 * 24 * time.Hour
	start := now.Add(-90 * 24 * time.Hour).Add(span * time.Duration(index) / time.Duration(plan.Conversations))
	messages := make([]*waHistorySync.HistorySyncMsg, 0, count)
	for position := count; position >= 1; position-- {
		at := start.Add(time.Duration(position) * time.Minute * 7)
		fromMe := next(&state)%4 == 0
		newest := position == count
		question := !fromMe && (next(&state)%9 == 0 || (newest && index%5 == 0))
		if newest && index%5 == 0 {
			fromMe = false
		}
		id := fmt.Sprintf("FR-%07d-%05d", index, position)
		messages = append(messages, historyMessage(chat, id, historyText(&state, question), fromMe, at))
	}
	newest := start.Add(time.Duration(count) * time.Minute * 7)
	return &waHistorySync.Conversation{
		ID: proto.String(chat.String()), Messages: messages, LastMsgTimestamp: proto.Uint64(uint64(newest.Unix())),
	}
}

// chunk is payload number `payload` (from zero): its conversations and the
// share of the history sent so far, in percent.
func (plan historyPlan) chunk(payload int, now time.Time) ([]*waHistorySync.Conversation, uint32) {
	counts := plan.counts()
	per := (plan.Conversations + plan.Payloads - 1) / plan.Payloads
	from, to := min(payload*per, plan.Conversations), min((payload+1)*per, plan.Conversations)
	conversations := make([]*waHistorySync.Conversation, 0, to-from)
	for index := from; index < to; index++ {
		conversations = append(conversations, plan.conversation(index, counts[index], now))
	}
	return conversations, uint32(100 * to / plan.Conversations)
}

// whatsAppClient is the connector's client of the account linked on runtime.
func whatsAppClient(runtime *Runtime) (*wa.WhatsAppClient, error) {
	for _, login := range runtime.bridge.GetAllCachedUserLogins() {
		if client, ok := login.Client.(*wa.WhatsAppClient); ok && client.Client != nil {
			return client, nil
		}
	}
	return nil, errors.New("no linked WhatsApp client")
}

// syncTypeOf is the kind of payload number `payload`: WhatsApp's first payload
// is the bootstrap, the rest are the recent history, in time windows.
func syncTypeOf(payload int) waHistorySync.HistorySync_HistorySyncType {
	if payload == 0 {
		return waHistorySync.HistorySync_INITIAL_BOOTSTRAP
	}
	return waHistorySync.HistorySync_RECENT
}

// sendHistory is the phone sending one payload of the first sync: it
// uploads the compressed history to the media host and notifies the companion
// with the keys to download it.
func sendHistory(ctx context.Context, client *wa.WhatsAppClient, plan historyPlan, payload int, now time.Time) error {
	conversations, progress := plan.chunk(payload, now)
	blob, err := proto.Marshal(&waHistorySync.HistorySync{
		SyncType: syncTypeOf(payload).Enum(), Conversations: conversations,
		ChunkOrder: proto.Uint32(uint32(payload + 1)), Progress: proto.Uint32(progress),
	})
	if err != nil {
		return err
	}
	var compressed bytes.Buffer
	writer := zlib.NewWriter(&compressed)
	if _, err := writer.Write(blob); err != nil {
		return err
	}
	if err := writer.Close(); err != nil {
		return err
	}
	uploaded, err := client.Client.Upload(ctx, compressed.Bytes(), whatsmeow.MediaHistory)
	if err != nil {
		return err
	}
	self := client.JID.ToNonAD()
	client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: self, Sender: self, IsFromMe: true},
			ID:            types.MessageID(fmt.Sprintf("3EB0HISTORY%04d", payload)), Timestamp: time.Now().Truncate(time.Second),
		},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type: waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION.Enum(),
			HistorySyncNotification: &waE2E.HistorySyncNotification{
				FileSHA256: uploaded.FileSHA256, FileLength: proto.Uint64(uploaded.FileLength), MediaKey: uploaded.MediaKey,
				FileEncSHA256: uploaded.FileEncSHA256, DirectPath: proto.String(uploaded.DirectPath),
				SyncType:   waE2E.HistorySyncType(syncTypeOf(payload)).Enum(),
				ChunkOrder: proto.Uint32(uint32(payload + 1)), Progress: proto.Uint32(progress),
			},
		}},
	})
	return nil
}
