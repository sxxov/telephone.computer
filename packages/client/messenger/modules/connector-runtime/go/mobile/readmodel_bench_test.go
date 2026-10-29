package mobile

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

const benchmarkEvents = 100_000

// seedReadModel writes events spread over chats directly, in one
// transaction: chat by chat, as a history import would, so observation order
// differs from source time. It returns every chat key.
func seedReadModel(b *testing.B, runtime *Runtime, chats int) []string {
	b.Helper()
	ctx := context.Background()
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		b.Fatal(err)
	}
	insertEvent, err := txn.PrepareContext(ctx, `INSERT INTO local_event(sequence,event_id,network,account_id,portal_id,receiver_id,
		message_id,part_id,revision_id,sender_id,source_time,text,reply_to_id,media_handle) VALUES (?,?,?,?,?,?,?,'','0',?,?,?,'','')`)
	if err != nil {
		b.Fatal(err)
	}
	insertTime, err := txn.PrepareContext(ctx, `INSERT INTO local_context_time_index(sequence,network,account_id,portal_id,receiver_id,source_time_order,valid)
		VALUES (?,?,?,?,?,?,1)`)
	if err != nil {
		b.Fatal(err)
	}
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	keys := make([]string, 0, chats)
	sequence := int64(0)
	for chat := range chats {
		portal := fmt.Sprintf("chat-%05d@s.whatsapp.net", chat)
		key := localmatrix.ChatKey(runtime.network, "account", portal)
		keys = append(keys, key)
		_, err := txn.ExecContext(ctx, `INSERT INTO local_chat(chat_key,network,account_id,portal_id,receiver_id,room_id) VALUES (?,?,?,?,?,?)`,
			key, runtime.network, "account", portal, "account", "!"+key+":"+localmatrix.ServerName)
		if err != nil {
			b.Fatal(err)
		}
		_, err = txn.ExecContext(ctx, `INSERT INTO portal(bridge_id,id,receiver,name,topic,avatar_id,avatar_hash,avatar_mxc,name_set,avatar_set,topic_set,in_space,room_type,metadata)
			VALUES (?,?,?,?,'','','','',1,0,0,0,'','{}')`, string(runtime.bridge.ID), portal, "account", "Chat "+strconv.Itoa(chat))
		if err != nil {
			b.Fatal(err)
		}
		for index := range benchmarkEvents / chats {
			sequence++
			sent := base.Add(time.Duration((chat*7919)%100_000+index*17) * time.Minute)
			sender := "peer-" + strconv.Itoa(index%3)
			text := strings.Repeat("message text ", 1+index%12)
			if _, err := insertEvent.ExecContext(ctx, sequence, "$"+strconv.FormatInt(sequence, 10)+":"+localmatrix.ServerName,
				runtime.network, "account", portal, "account", "message-"+strconv.FormatInt(sequence, 10), sender,
				sent.Format(time.RFC3339Nano), text); err != nil {
				b.Fatal(err)
			}
			if _, err := insertTime.ExecContext(ctx, sequence, runtime.network, "account", portal, "account",
				sent.Format("2006-01-02T15:04:05.000000000Z")); err != nil {
				b.Fatal(err)
			}
		}
	}
	if err := txn.Commit(); err != nil {
		b.Fatal(err)
	}
	if _, err := runtime.db.ExecContext(ctx, `ANALYZE`); err != nil {
		b.Fatal(err)
	}
	return keys
}

func reportPercentiles(b *testing.B, durations []time.Duration) {
	slices.Sort(durations)
	at := func(fraction float64) float64 {
		return float64(durations[int(fraction*float64(len(durations)-1))].Microseconds()) / 1000
	}
	b.ReportMetric(at(0.5), "p50-ms")
	b.ReportMetric(at(0.95), "p95-ms")
	b.ReportMetric(at(1), "max-ms")
}

// BenchmarkReadModel100kEvents measures native calls end to end (JSON request,
// validation, the read, the response encoding) on 100,000 events. Run it with
// `go test ./mobile -run '^$' -bench ReadModel -benchtime 400x`.
func BenchmarkReadModel100kEvents(b *testing.B) {
	for _, chats := range []int{1_000, 10_000} {
		b.Run(fmt.Sprintf("%dchats", chats), func(b *testing.B) {
			path := filepath.Join(b.TempDir(), "bench.db")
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
			keys := seedReadModel(b, runtime, chats)
			b.Run("listChats", func(b *testing.B) { benchmarkListChats(b, runtime) })
			b.Run("readTimeline", func(b *testing.B) { benchmarkReadTimeline(b, runtime, keys) })
		})
	}
}

func benchmarkListChats(b *testing.B, runtime *Runtime) {
	// Page through the whole list repeatedly, 50 chats a page.
	cursors := []any{nil}
	durations := make([]time.Duration, 0, b.N)
	b.ResetTimer()
	for iteration := range b.N {
		cursor := cursors[iteration%len(cursors)]
		request := nativeRequest(b, runtime, map[string]any{"limit": 50, "cursor": cursor})
		started := time.Now()
		encoded, err := runtime.Call("listChats", request)
		durations = append(durations, time.Since(started))
		if err != nil {
			b.Fatal(err)
		}
		var page listChatsResponse
		if err := json.Unmarshal([]byte(encoded), &page); err != nil || len(page.Chats) == 0 {
			b.Fatalf("listChats page: %v", err)
		}
		if page.NextCursor != nil && iteration+1 == len(cursors) {
			cursors = append(cursors, *page.NextCursor)
		}
	}
	b.StopTimer()
	reportPercentiles(b, durations)
}

func benchmarkReadTimeline(b *testing.B, runtime *Runtime, keys []string) {
	random := rand.New(rand.NewPCG(1, 2))
	durations := make([]time.Duration, 0, b.N)
	b.ResetTimer()
	for range b.N {
		fields := map[string]any{"limit": 50, "chatKey": keys[random.IntN(len(keys))]}
		if random.IntN(2) == 0 {
			at := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).Add(time.Duration(random.IntN(3_000_000)) * time.Minute)
			fields["before"] = at.Format("2006-01-02T15:04:05.000000000Z") + "/" + strconv.Itoa(1+random.IntN(benchmarkEvents))
		}
		request := nativeRequest(b, runtime, fields)
		started := time.Now()
		_, err := runtime.Call("readTimeline", request)
		durations = append(durations, time.Since(started))
		if err != nil {
			b.Fatal(err)
		}
	}
	b.StopTimer()
	reportPercentiles(b, durations)
}
