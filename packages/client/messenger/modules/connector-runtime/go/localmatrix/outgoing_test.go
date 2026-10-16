package localmatrix

import (
	"bytes"
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"

	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

func TestSendOutboxValidatesAnAttachmentCommand(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
	defer db.Close()
	file := func(kind string) *SendAttachment {
		return &SendAttachment{Kind: kind, Name: "notes.txt", Mime: "text/plain", Size: 12}
	}
	place := &SendAttachment{Kind: "location", LatitudeE6: 3_139_000, LongitudeE6: 101_686_900}
	for name, test := range map[string]struct {
		text       string
		attachment *SendAttachment
		ok         bool
	}{
		"a file with no caption":     {"", file("file"), true},
		"a captioned image":          {"lunch", file("image"), true},
		"a place with no text":       {"", place, true},
		"no text and no attachment":  {"", nil, false},
		"an unknown kind":            {"", file("sticker"), false},
		"a file without a name":      {"", &SendAttachment{Kind: "file", Size: 12}, false},
		"an empty file":              {"", &SendAttachment{Kind: "file", Name: "a", Size: 0}, false},
		"a file with a place's data": {"", &SendAttachment{Kind: "file", Name: "a", Size: 1, LatitudeE6: 5}, false},
		"a place with a file's name": {"", &SendAttachment{Kind: "location", Name: "a"}, false},
		"a place past the pole":      {"", &SendAttachment{Kind: "location", LatitudeE6: 90_000_001}, false},
		"a NUL in the name":          {"", &SendAttachment{Kind: "file", Name: "a\x00b", Size: 1}, false},
		"an oversized name":          {"", &SendAttachment{Kind: "file", Name: strings.Repeat("n", MaxSendNameBytes+1), Size: 1}, false},
	} {
		command := testSendCommand("account-a", "command-"+strings.ReplaceAll(name, " ", "-"))
		command.Text, command.Attachment = test.text, test.attachment
		_, err := store.ClaimSend(ctx, command, "txn-"+command.CommandID, "$event-"+command.CommandID)
		if (err == nil) != test.ok {
			t.Errorf("%s: err = %v, want ok = %v", name, err, test.ok)
		}
	}
	// A repeated claim of an attachment command returns the saved one, and a
	// claim of the same id for another attachment conflicts.
	command := testSendCommand("account-a", "command-repeat")
	command.Text, command.Attachment = "", file("file")
	first, err := store.ClaimSend(ctx, command, "txn-repeat", "$event-repeat")
	if err != nil {
		t.Fatal(err)
	}
	again, err := store.ClaimSend(ctx, command, "txn-other", "$event-other")
	if err != nil || again.SourceTransactionID != first.SourceTransactionID || again.Command.Attachment == nil || again.Command.Attachment.Name != "notes.txt" {
		t.Fatalf("repeated claim: %+v, %v", again, err)
	}
	command.Attachment = file("image")
	if _, err := store.ClaimSend(ctx, command, "txn-repeat", "$event-repeat"); err == nil {
		t.Fatal("the same command id claimed another attachment")
	}
}

func TestHeldOutgoingFilesAreServedToTheBridgeBotUntilReleased(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	connector, err := NewConnector(store, "whatsapp")
	if err != nil {
		t.Fatal(err)
	}
	bot := connector.BotIntent()
	data := []byte("the picture's bytes")
	uri, release, err := connector.HoldOutgoing(data)
	if err != nil {
		t.Fatal(err)
	}
	other, releaseOther, err := connector.HoldOutgoing([]byte("another"))
	if err != nil || other == uri {
		t.Fatalf("two sends share a handle: %v", err)
	}
	defer releaseOther()
	if got, err := bot.DownloadMedia(ctx, uri, nil); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("held file read: %q, %v", got, err)
	}
	// The handle is not a stored media handle: nothing names it in the database.
	if _, err := connector.ParseContentURI(ctx, uri); err == nil {
		t.Fatal("a held outgoing file was parsed as a stored media handle")
	}
	if _, err := bot.DownloadMedia(ctx, uri, &event.EncryptedFileInfo{}); err == nil {
		t.Fatal("a held file was served as an encrypted one")
	}
	if _, err := bot.DownloadMedia(ctx, id.ContentURIString("mxc://"+ServerName+"/"+strings.Repeat("0", 48)), nil); err == nil {
		t.Fatal("an unknown handle was served")
	}
	release()
	if _, err := bot.DownloadMedia(ctx, uri, nil); err == nil {
		t.Fatal("a released file was served")
	}
	if got, err := bot.DownloadMedia(ctx, other, nil); err != nil || string(got) != "another" {
		t.Fatalf("releasing one send dropped another's file: %q, %v", got, err)
	}
}

func TestBoundNameKeepsWholeCharactersWithinTheUnits(t *testing.T) {
	for name, test := range map[string]struct {
		in    string
		units int
		want  string
	}{
		"short":                {"notes.txt", 255, "notes.txt"},
		"cut":                  {"abcdef", 4, "abcd"},
		"emoji count two":      {"a😀b", 3, "a😀"},
		"emoji is not split":   {"a😀b", 2, "a"},
		"chinese is one unit":  {"报告报告", 3, "报告报"},
		"invalid UTF-8 leaves": {"ab\xffcd", 10, "abcd"},
	} {
		if got := boundName(test.in, test.units); got != test.want {
			t.Errorf("%s: boundName(%q, %d) = %q, want %q", name, test.in, test.units, got, test.want)
		}
	}
}
