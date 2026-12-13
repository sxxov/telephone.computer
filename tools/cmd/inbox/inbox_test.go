package main

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	"telephone.computer/shared/harness/templates"
)

// coreSQLite is the template of the files the inbox is written into: migrated core.sqlite, by core/store.
var coreSQLite = templates.New(store.Open)

var errEnough = errors.New("observed enough")

// readInbox returns the first snapshot the core's ObserveInbox sends of s's main list.
func readInbox(t *testing.T, s *store.Store) []*corev1.InboxRow {
	t.Helper()
	var rows []*corev1.InboxRow
	err := s.ObserveInbox(t.Context(), &corev1.ObserveInboxRequest{Filter: corev1.InboxFilter_INBOX_FILTER_ALL,
		Limit: 100}, nil, func(response *corev1.ObserveInboxResponse) error {
		rows = response.GetRows()
		return errEnough
	})
	if !errors.Is(err, errEnough) {
		t.Fatalf("ObserveInbox: %v", err)
	}
	return rows
}

// The core lists every chat the tool wrote, newest first, each with its title, its kind, its unread count and its
// newest message's text, and the chat's timeline holds each of its messages.
func TestTheCoreListsTheInboxNewestFirstAndOpensEachChat(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	if err := Write(t.Context(), s, now); err != nil {
		t.Fatal(err)
	}

	rows := readInbox(t, s)
	if len(rows) != len(chats) {
		t.Fatalf("the inbox lists %d chats, want %d", len(rows), len(chats))
	}
	for i, chat := range chats {
		row := rows[i]
		kind := corev1.ChatKind_CHAT_KIND_DIRECT
		if chat.group {
			kind = corev1.ChatKind_CHAT_KIND_GROUP
		}
		newest := chat.lines[len(chat.lines)-1].text
		if row.GetTitle() != chat.title || row.GetKind() != kind || row.GetUnread() != uint32(chat.unread) ||
			row.GetPreview().GetMessage().GetSummary().GetText() != newest || !row.GetLastActivityAt().AsTime().Equal(now.Add(-chat.ago)) {
			t.Errorf("row %d is %q %v, %d unread, %q at %v; want %q %v, %d unread, %q at %v", i, row.GetTitle(),
				row.GetKind(), row.GetUnread(), row.GetPreview().GetMessage().GetSummary().GetText(), row.GetLastActivityAt().AsTime(),
				chat.title, kind, chat.unread, newest, now.Add(-chat.ago))
		}
		if texts := readTimelineTexts(t, s, row.GetKey()); !slices.Equal(texts, listTexts(chat)) {
			t.Errorf("%s's timeline holds %q, want %q", chat.title, texts, listTexts(chat))
		}
	}
}

// The tool makes only a new file: it leaves one that is there, which may be an app's own core.sqlite, as it was.
func TestAFileThatIsThereIsLeftAsItWas(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "core.sqlite")
	if err := os.WriteFile(path, []byte("an app's own"), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := writeFile(t.Context(), path, time.Now()); err == nil {
		t.Error("writeFile over a file that is there returned no error")
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "an app's own" {
		t.Errorf("the file holds %q (%v), want it as it was", data, err)
	}
}

// A new file at a path whose folder is missing is made with its folder, and holds the inbox once closed.
func TestANewFileHoldsTheInbox(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "Application Support", "core", "core.sqlite")
	if err := writeFile(t.Context(), path, time.Now()); err != nil {
		t.Fatal(err)
	}

	s, err := store.Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if rows := readInbox(t, s); len(rows) != len(chats) {
		t.Errorf("the file's inbox lists %d chats, want %d", len(rows), len(chats))
	}
}

// A path relative to the working directory names a file there, as a shell's does.
func TestARelativePathIsMadeInTheWorkingDirectory(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	if err := writeFile(t.Context(), filepath.Join(".build", "inbox", "core.sqlite"), time.Now()); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(filepath.Join(dir, ".build", "inbox", "core.sqlite")); err != nil {
		t.Errorf("no core.sqlite under the working directory: %v", err)
	}
}

func readTimelineTexts(t *testing.T, s *store.Store, key string) []string {
	t.Helper()
	var texts []string
	err := s.ObserveTimeline(t.Context(), &corev1.ObserveTimelineRequest{ChatKey: key, Limit: 100}, time.UTC,
		func(response *corev1.ObserveTimelineResponse) error {
			for _, row := range response.GetRows() {
				texts = append(texts, row.GetText())
			}
			return errEnough
		})
	if !errors.Is(err, errEnough) {
		t.Fatalf("ObserveTimeline(%s): %v", key, err)
	}
	return texts
}

func listTexts(chat fakeChat) []string {
	texts := make([]string, len(chat.lines))
	for i, message := range chat.lines {
		texts[i] = message.text
	}
	return texts
}
