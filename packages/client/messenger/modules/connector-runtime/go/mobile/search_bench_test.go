package mobile

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/searchtext"
)

// searchBenchText gives each message a mix of common and rare English, Malay
// and Chinese words. Half the messages hold the pairs of 明天见 without the
// run, so that query reads its whole scan budget on most calls.
func searchBenchText(index int) string {
	words := []string{"see you later"}
	if index%3 == 0 {
		words = append(words, "meeting at the cafe")
	}
	if index%5 == 0 {
		words = append(words, "jumpa di kafé esok")
	}
	if index%1000 == 0 {
		words = append(words, "kafeteria baru")
	}
	if index%2 == 0 {
		words = append(words, "明天 天见")
	}
	if index%4 == 0 {
		words = append(words, "好的")
	}
	if index%997 == 0 {
		words = append(words, "我们明天见面吧")
	}
	return strings.Join(words, " ")
}

// seedSearch writes events and their index rows directly, chat by chat, and
// runs no ANALYZE: a device's database has no statistics.
func seedSearch(b *testing.B, runtime *Runtime, chats int) []string {
	b.Helper()
	ctx := context.Background()
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		b.Fatal(err)
	}
	insertEvent, err := txn.PrepareContext(ctx, `INSERT INTO local_event(sequence,event_id,network,account_id,portal_id,receiver_id,
		message_id,part_id,revision_id,sender_id,source_time,text,reply_to_id,media_handle) VALUES (?,?,?,?,?,?,?,'','0','peer',?,?,'','')`)
	if err != nil {
		b.Fatal(err)
	}
	insertSearch, err := txn.PrepareContext(ctx, `INSERT INTO local_event_search(rowid, body, chat_key) VALUES (?,?,?)`)
	if err != nil {
		b.Fatal(err)
	}
	keys := make([]string, 0, chats)
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for sequence := int64(1); sequence <= benchmarkEvents; sequence++ {
		chat := int(sequence-1) / (benchmarkEvents / chats)
		portal := fmt.Sprintf("chat-%05d@s.whatsapp.net", chat)
		key := localmatrix.ChatKey(runtime.network, "account", portal)
		if len(keys) == chat {
			keys = append(keys, key)
			_, err := txn.ExecContext(ctx, `INSERT INTO local_chat(chat_key,network,account_id,portal_id,receiver_id,room_id) VALUES (?,?,?,?,?,?)`,
				key, runtime.network, "account", portal, "account", "!"+key+":"+localmatrix.ServerName)
			if err != nil {
				b.Fatal(err)
			}
		}
		text := searchBenchText(int(sequence))
		if _, err := insertEvent.ExecContext(ctx, sequence, "$"+strconv.FormatInt(sequence, 10)+":"+localmatrix.ServerName,
			runtime.network, "account", portal, "account", "message-"+strconv.FormatInt(sequence, 10),
			base.Add(time.Duration(sequence)*time.Minute).Format(time.RFC3339Nano), text); err != nil {
			b.Fatal(err)
		}
		if _, err := insertSearch.ExecContext(ctx, sequence, searchtext.IndexText(text), key); err != nil {
			b.Fatal(err)
		}
	}
	if err := txn.Commit(); err != nil {
		b.Fatal(err)
	}
	return keys
}

// BenchmarkSearchMessages100kEvents measures searchMessages end to end on
// 100,000 events in 100 chats: the first page of each query, and a page in
// one chat. Run it with
// `go test -tags sqlite_fts5 ./mobile -run '^$' -bench SearchMessages -benchtime 200x`.
func BenchmarkSearchMessages100kEvents(b *testing.B) {
	path := filepath.Join(b.TempDir(), "search-bench.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		b.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		b.Fatal(err)
	}
	defer func() {
		if err := runtime.Close(); err != nil {
			b.Error(err)
		}
	}()
	keys := seedSearch(b, runtime, 100)
	for _, item := range []struct {
		name, query string
		scoped      bool
	}{
		{"english-common", "meeting", false},
		{"english-common-one-chat", "meeting", true},
		{"english-rare", "kafeteria", false},
		{"malay-diacritic", "kafé esok", false},
		{"chinese-1", "好", false},
		{"chinese-2", "明天", false},
		{"chinese-2-one-chat", "明天", true},
		{"chinese-3-rare-run", "明天见", false},
		{"chinese-3-rare-run-one-chat", "明天见", true},
	} {
		b.Run(item.name, func(b *testing.B) {
			durations := make([]time.Duration, 0, b.N)
			b.ResetTimer()
			for iteration := range b.N {
				fields := map[string]any{"query": item.query}
				if item.scoped {
					fields["chatKey"] = keys[iteration%len(keys)]
				}
				request := nativeRequest(b, runtime, fields)
				started := time.Now()
				encoded, err := runtime.Call("searchMessages", request)
				durations = append(durations, time.Since(started))
				var page searchMessagesResponse
				if err != nil || json.Unmarshal([]byte(encoded), &page) != nil {
					b.Fatalf("searchMessages %q: %v", item.query, err)
				}
			}
			b.StopTimer()
			reportPercentiles(b, durations)
		})
	}
}
