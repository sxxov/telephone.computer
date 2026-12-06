package store

import (
	"context"
	"fmt"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// What each commit costs an open conversation bar: the read again, with its history counted over a 50k-message chat
// and the held server state, naming a thousand funded chats, decoded, and an empty Diff.
func BenchmarkChatBarReadAgainWithNoChange(b *testing.B) {
	s := coreSQLite.Open(b)
	if _, err := seedLargeChat(s); err != nil {
		b.Fatal(err)
	}
	keys := make([]string, 1000)
	for i := range keys {
		keys[i] = fmt.Sprintf("%064x", i)
	}
	state, err := proto.Marshal(&apiv1.GetStateResponse{Funded: &apiv1.FundedChats{Keys: keys}})
	if err != nil {
		b.Fatal(err)
	}
	if err := s.Write(context.Background(), func(q *coredb.Queries) error {
		return q.SetServerState(context.Background(), coredb.SetServerStateParams{Etag: `"1"`, State: state})
	}); err != nil {
		b.Fatal(err)
	}
	read := func() []*corev1.ChatRow {
		var rows []*corev1.ChatRow
		if err := s.Read(context.Background(), func(q *coredb.Queries) error {
			chats, err := q.ListChatBar(context.Background(),
				coredb.ListChatBarParams{DirectKind: string(database.RoomTypeDM), Key: seedKey})
			for _, chat := range chats {
				funded, err := isChatFunded(context.Background(), q, chat.Key)
				if err != nil {
					return err
				}
				row, err := buildChatRow(chat, funded, testNetworks, time.Now())
				if err != nil {
					return err
				}
				rows = append(rows, row)
			}
			return err
		}); err != nil {
			b.Fatal(err)
		}
		if len(rows) != 1 || rows[0].History.Loaded != largeChat {
			b.Fatalf("the bar read %v; want the chat with its %d messages", rows, largeChat)
		}
		return rows
	}
	sent := read()
	for b.Loop() {
		if _, changed := Diff(sent, read(), corev1.NewObserveChatResponse); changed {
			b.Fatal("the row changed")
		}
	}
}
