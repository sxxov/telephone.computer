package readmodel

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/searchtext"
)

// searchAll follows a search's cursors to the end and names each match by
// chat and message.
func searchAll(t *testing.T, fixture readModelFixture, query SearchQuery) []string {
	t.Helper()
	var found []string
	for pages := 0; ; pages++ {
		if pages > 50 {
			t.Fatalf("search %q did not finish", query.Text)
		}
		page, err := SearchMessages(fixture.ctx, fixture.readers, query)
		if err != nil {
			t.Fatalf("search %q: %v", query.Text, err)
		}
		for _, match := range page.Matches {
			found = append(found, match.ConversationID+"/"+match.Event.MessageID)
		}
		if page.Next == 0 {
			return found
		}
		query.Before = page.Next
	}
}

func TestSearchMessagesFindsEnglishMalayAndChineseInOneChatAndAcrossChats(t *testing.T) {
	fixture := openReadModelFixture(t)
	for index, message := range [][3]string{
		{"chat-a", "a1", "Jumpa di kafé esok pagi"},
		{"chat-a", "a2", "Meeting moved to 3pm"},
		{"chat-a", "a3", "明天见"},
		{"chat-a", "a4", "你好吗"},
		{"chat-b", "b1", "KAFE tutup hari ini"},
		{"chat-b", "b2", "meeting notes attached"},
		{"chat-b", "b3", "明天 天见"},
		{"chat-b", "b4", "好的，明天见面"},
	} {
		fixture.save(t, whatsAppMessage(message[0], message[1], "peer", message[2], index))
	}
	chatA, chatB := localmatrix.ChatKey("whatsapp", "owner", "chat-a"), localmatrix.ChatKey("whatsapp", "owner", "chat-b")
	for _, check := range []struct {
		text, chatKey string
		want          []string
	}{
		// English: 1, 2 and 3+ characters, by prefix and ignoring case.
		{"m", "", []string{"chat-b/b2", "chat-a/a2"}},
		{"me", chatA, []string{"chat-a/a2"}},
		{"MEET", "", []string{"chat-b/b2", "chat-a/a2"}},
		{"meet", chatB, []string{"chat-b/b2"}},
		// Malay: diacritics and case fold both ways.
		{"k", "", []string{"chat-b/b1", "chat-a/a1"}},
		{"ka", chatB, []string{"chat-b/b1"}},
		{"kafé", "", []string{"chat-b/b1", "chat-a/a1"}},
		{"Kafe", chatA, []string{"chat-a/a1"}},
		{"esok pagi", "", []string{"chat-a/a1"}},
		// Chinese: one character, a pair, and longer runs confirmed exactly.
		{"好", "", []string{"chat-b/b4", "chat-a/a4"}},
		{"好", chatB, []string{"chat-b/b4"}},
		{"明天", "", []string{"chat-b/b4", "chat-b/b3", "chat-a/a3"}},
		{"明天", chatA, []string{"chat-a/a3"}},
		{"明天见", "", []string{"chat-b/b4", "chat-a/a3"}},
		{"明天见", chatB, []string{"chat-b/b4"}},
		{"明天见面", "", []string{"chat-b/b4"}},
		{"天见", chatB, []string{"chat-b/b4", "chat-b/b3"}},
		// Nothing to search for, or nothing that matches.
		{"!!!", "", nil},
		{"kafeteria", "", nil},
	} {
		got := searchAll(t, fixture, SearchQuery{Network: "whatsapp", ChatKey: check.chatKey, Text: check.text, Limit: 10, ScanMax: 40})
		if !slices.Equal(got, check.want) {
			t.Errorf("search %q in %q: %v, want %v", check.text, check.chatKey, got, check.want)
		}
	}
}

func TestSearchMessagesShowsMessagesAsTheTimelineDoes(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.exec(t, `INSERT INTO portal(bridge_id, id, receiver, name, avatar_mxc) VALUES (?, 'thread', 'owner', 'Thread', '')`,
		localmatrix.BridgeID("facebook_messenger"))
	messenger := localmatrix.InboundMessage{Network: "facebook_messenger", AccountID: "owner", PortalID: "thread", MessageID: "edited",
		SenderID: "peer", SourceTime: baseTime, Text: "before the edit"}
	originalSequence := fixture.save(t, messenger)
	messenger.RevisionID, messenger.Text = "messenger_ls_edit:1", "after the edit"
	messenger.SourceEvidence = &localmatrix.SourceEditEvidence{Family: "messenger_ls_edit", Token: "1"}
	editSequence := fixture.save(t, messenger)

	query := SearchQuery{Network: "facebook_messenger", Text: "edit", Limit: 10, ScanMax: 40}
	page, err := SearchMessages(fixture.ctx, fixture.readers, query)
	if err != nil || len(page.Matches) != 1 || page.Next != 0 || page.Indexing {
		t.Fatalf("search edited message: %+v, %v", page, err)
	}
	match := page.Matches[0]
	if match.ChatKey != localmatrix.ChatKey("facebook_messenger", "owner", "thread") || match.AccountID != "owner" ||
		match.ConversationID != "thread" || match.Title == nil || *match.Title != "Thread" || match.Cursor != editSequence ||
		match.Event.Sequence != originalSequence || !match.Event.Edited || match.Event.Text != "after the edit" {
		t.Fatalf("edited message match: %+v", match)
	}
	if stale := searchAll(t, fixture, SearchQuery{Network: "facebook_messenger", Text: "before", Limit: 10, ScanMax: 40}); stale != nil {
		t.Fatalf("an edit's replaced text still matches: %v", stale)
	}
	if other := searchAll(t, fixture, SearchQuery{Network: "whatsapp", Text: "edit", Limit: 10, ScanMax: 40}); other != nil {
		t.Fatalf("another network's message matched: %v", other)
	}
}

func TestSearchMessagesPagesNewestFirstAndBoundsEachRead(t *testing.T) {
	fixture := openReadModelFixture(t)
	matches := []int64{
		fixture.save(t, whatsAppMessage("chat", "match-1", "peer", "明天见 one", 0)),
		fixture.save(t, whatsAppMessage("chat", "match-2", "peer", "明天见 two", 1)),
	}
	for index, id := range []string{"decoy-1", "decoy-2", "decoy-3"} {
		fixture.save(t, whatsAppMessage("chat", id, "peer", "明天 天见", 2+index))
	}
	// The three newest entries hold both pairs but not the run: a read bounded
	// to three entries returns nothing yet, with a cursor past them.
	query := SearchQuery{Network: "whatsapp", Text: "明天见", Limit: 2, ScanMax: 3}
	first, err := SearchMessages(fixture.ctx, fixture.readers, query)
	if err != nil || len(first.Matches) != 0 || first.Next == 0 {
		t.Fatalf("bounded first page: %+v, %v", first, err)
	}
	query.Before = first.Next
	second, err := SearchMessages(fixture.ctx, fixture.readers, query)
	if err != nil || second.Next != 0 || len(second.Matches) != 2 ||
		second.Matches[0].Event.Sequence != matches[1] || second.Matches[1].Event.Sequence != matches[0] {
		t.Fatalf("second page: %+v, %v", second, err)
	}

	for index := range 5 {
		fixture.save(t, whatsAppMessage("other", "hello-"+string(rune('a'+index)), "peer", "hello", 10+index))
	}
	got := searchAll(t, fixture, SearchQuery{Network: "whatsapp", Text: "hello", Limit: 2, ScanMax: 8})
	want := []string{"other/hello-e", "other/hello-d", "other/hello-c", "other/hello-b", "other/hello-a"}
	if !slices.Equal(got, want) {
		t.Fatalf("paged search %v, want %v", got, want)
	}
	for _, invalid := range []SearchQuery{
		{Network: "whatsapp", Text: "hello", ScanMax: 8},
		{Network: "whatsapp", Text: "hello", Limit: 2},
		{Network: "whatsapp", Text: "hello", Limit: 2, ScanMax: 8, Before: -1},
		{Network: "whatsapp", Text: "hello", Limit: 2, ScanMax: 8, ChatKey: "not-a-chat-key"},
	} {
		if _, err := SearchMessages(fixture.ctx, fixture.readers, invalid); !errors.Is(err, ErrInvalidQuery) {
			t.Fatalf("invalid search %+v returned %v", invalid, err)
		}
	}
}

func TestSearchMessagesReportsAnUnfinishedIndex(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.save(t, whatsAppMessage("chat", "m", "peer", "hello", 0))
	fixture.exec(t, `UPDATE local_event_search_progress SET target_sequence = 10`)
	page, err := SearchMessages(fixture.ctx, fixture.readers, SearchQuery{Network: "whatsapp", Text: "hello", Limit: 10, ScanMax: 40})
	if err != nil || !page.Indexing || len(page.Matches) != 1 {
		t.Fatalf("search during backfill: %+v, %v", page, err)
	}
	empty, err := SearchMessages(fixture.ctx, fixture.readers, SearchQuery{Network: "whatsapp", Text: "?", Limit: 10, ScanMax: 40})
	if err != nil || !empty.Indexing || len(empty.Matches) != 0 || empty.Next != 0 {
		t.Fatalf("empty search during backfill: %+v, %v", empty, err)
	}
}

// No search reads a chat: the index yields the rows, and each row is read by
// its key.
func TestSearchQueriesUseTheIndexes(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.save(t, whatsAppMessage("chat-a", "a", "peer", "明天见", 0))
	plan := func(query string, args ...any) string {
		rows, err := fixture.readers.QueryContext(fixture.ctx, "EXPLAIN QUERY PLAN "+query, args...)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var details []string
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			details = append(details, detail)
		}
		return strings.Join(details, "\n")
	}
	chatKey := localmatrix.ChatKey("whatsapp", "owner", "chat-a")
	hits := plan(searchHits, `chat_key : "`+chatKey+`" AND body : (`+searchtext.ParseQuery("明天见").Match+`)`, int64(1<<62), 51)
	if !strings.Contains(hits, "VIRTUAL TABLE INDEX") || strings.Contains(hits, "TEMP B-TREE") || strings.Count(hits, "\n") != 0 {
		t.Fatalf("index entries are not read in index order:\n%s", hits)
	}
	// The edit lookup that timelines share seeks the message's own rows; on a
	// device, where SQLite has no statistics, ordering by sequence through
	// the chat index walked the whole chat for every unedited message.
	match := plan(searchMatch(1), int64(1), "whatsapp", "明天见")
	for _, want := range []string{"SEARCH m USING INTEGER PRIMARY KEY (rowid=?)", "SEARCH c USING INDEX sqlite_autoindex_local_chat_2",
		"SEARCH e USING INDEX sqlite_autoindex_local_event_2",
		"SEARCH r USING INDEX sqlite_autoindex_local_event_2 (network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? AND part_id=?)"} {
		if !strings.Contains(match, want) {
			t.Fatalf("match read lacks %q:\n%s", want, match)
		}
	}
	if strings.Contains(match, "SCAN") {
		t.Fatalf("match read scans a table:\n%s", match)
	}
}

// The longest query the bridge accepts, 256 Chinese characters, is 255 pair
// terms and one confirmation in a single FTS5 expression.
func TestSearchMessagesAcceptsTheLongestQuery(t *testing.T) {
	fixture := openReadModelFixture(t)
	run := make([]rune, 0, 256)
	for index := range 256 {
		run = append(run, rune(0x4e00+index))
	}
	fixture.save(t, whatsAppMessage("chat", "long", "peer", "前 "+string(run)+" 后", 0))
	for _, text := range []string{string(run), strings.TrimSpace(strings.Repeat("a ", 128)), strings.Repeat(`x"`, 128)} {
		page, err := SearchMessages(fixture.ctx, fixture.readers, SearchQuery{Network: "whatsapp", Text: text, Limit: 10, ScanMax: 40})
		if err != nil {
			t.Fatalf("search %d characters: %v", len([]rune(text)), err)
		}
		if want := text == string(run); (len(page.Matches) == 1) != want {
			t.Fatalf("search %d characters matched %d", len([]rune(text)), len(page.Matches))
		}
	}
}
