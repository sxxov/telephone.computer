package mobile

import (
	"errors"
	"strconv"
	"strings"
	"testing"

	"telephone.computer/connector-runtime/localmatrix"
)

func TestNativeSearchMessagesRoundTripsPagesAndChatScope(t *testing.T) {
	runtime := openReadModelRuntime(t, "whatsapp")
	saveReadModelMessage(t, runtime, "chat-a", "a1", "Jumpa di kafé esok", 0)
	saveReadModelMessage(t, runtime, "chat-a", "a2", "我们明天见面吧", 1)
	saveReadModelMessage(t, runtime, "chat-b", "b1", "KAFE closed", 2)
	saveReadModelMessage(t, runtime, "chat-b", "b2", "明天 天见", 3)

	all := callNative[searchMessagesResponse](t, runtime, "searchMessages", nativeRequest(t, runtime, map[string]any{"query": "kafe"}))
	if len(all.Matches) != 2 || all.NextCursor != nil || all.Indexing ||
		all.Matches[0].Event.MessageID != "b1" || all.Matches[1].Event.MessageID != "a1" ||
		all.Matches[1].ConversationID != "chat-a" || all.Matches[1].AccountID != "account" || all.Matches[1].Title != nil {
		t.Fatalf("search every chat: %+v", all)
	}
	chatA := localmatrix.ChatKey("whatsapp", "account", "chat-a")
	scoped := callNative[searchMessagesResponse](t, runtime, "searchMessages",
		nativeRequest(t, runtime, map[string]any{"query": "明天见", "chatKey": chatA}))
	if len(scoped.Matches) != 1 || scoped.Matches[0].ChatKey != chatA || scoped.Matches[0].Event.Text != "我们明天见面吧" {
		t.Fatalf("search one chat: %+v", scoped)
	}
	confirmed := callNative[searchMessagesResponse](t, runtime, "searchMessages", nativeRequest(t, runtime, map[string]any{"query": "明天见"}))
	if len(confirmed.Matches) != 1 || confirmed.Matches[0].Event.MessageID != "a2" {
		t.Fatalf("a run that only shares pairs matched: %+v", confirmed)
	}

	for _, invalid := range []map[string]any{
		{"query": ""},
		{"query": strings.Repeat("a", 257)},
		{"query": "kafe", "cursor": "0"},
		{"query": "kafe", "cursor": "next"},
		{"query": "kafe", "chatKey": "chat-a"},
		{"query": "kafe", "limit": 10},
	} {
		if _, err := runtime.Call("searchMessages", nativeRequest(t, runtime, invalid)); !errors.Is(err, errNativeRequest) {
			t.Fatalf("invalid search %v returned %v", invalid, err)
		}
	}
	if _, err := runtime.Call("searchMessages", nativeRequest(t, runtime, map[string]any{"query": "kafe", "generation": strings.Repeat("0", 48)})); err == nil {
		t.Fatal("a stale connection handle searched")
	}
}

// A page stops before it outgrows the native page budget, and its cursor
// resumes after the last match it carries.
func TestNativeSearchMessagesKeepsPagesWithinTheByteBudget(t *testing.T) {
	runtime := openReadModelRuntime(t, "facebook_messenger")
	const messages = 40
	for index := range messages {
		text := "needle " + strings.Repeat("word ", (localmatrix.MaxTextBytes-20)/5)
		saveReadModelMessage(t, runtime, "thread", "m"+strconv.Itoa(index), text, index)
	}
	seen := map[string]bool{}
	var cursor any
	pages := 0
	for ; ; pages++ {
		if pages > 3 {
			t.Fatal("search paging did not finish")
		}
		page := callNative[searchMessagesResponse](t, runtime, "searchMessages",
			nativeRequest(t, runtime, map[string]any{"query": "needle", "cursor": cursor}))
		if len(page.Matches) == 0 {
			t.Fatalf("page %d is empty, next %v", pages, page.NextCursor)
		}
		for _, match := range page.Matches {
			if seen[match.Event.MessageID] {
				t.Fatalf("match %s repeated", match.Event.MessageID)
			}
			seen[match.Event.MessageID] = true
		}
		if page.NextCursor == nil {
			break
		}
		cursor = *page.NextCursor
	}
	if len(seen) != messages || pages == 0 {
		t.Fatalf("paged search found %d of %d messages in %d pages; want a page cut by its size", len(seen), messages, pages+1)
	}
}
