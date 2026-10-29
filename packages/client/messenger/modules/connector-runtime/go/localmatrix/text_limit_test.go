package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

// A message's text is bounded by WhatsApp's own longest message, 65,536
// characters (C150): the longest a person can write is kept whole, and only
// what no source could have sent is refused.
func TestTheLongestMessageWhatsAppAllowsIsKeptWholeAndNoMoreThanItIs(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "connector.db"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	// 65,536 characters of four bytes each: the most bytes a message of WhatsApp's longest length can take.
	longest := strings.Repeat("\U0001F600", 65_536)
	message := InboundMessage{Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-1", ReceiverID: "owner-a",
		MessageID: "long-1", RevisionID: "0", SenderID: "peer-1", SourceTime: time.Date(2026, 9, 28, 8, 0, 0, 0, time.UTC), Text: longest}
	if _, err := store.SaveInbound(ctx, message); err != nil {
		t.Fatalf("the longest message WhatsApp allows was refused: %v", err)
	}
	var kept string
	if err := db.QueryRowContext(ctx, `SELECT text FROM local_event WHERE message_id = 'long-1'`).Scan(&kept); err != nil || kept != longest {
		t.Fatalf("the saved text is %d bytes, %v; want the whole %d", len(kept), err, len(longest))
	}
	// One character more than WhatsApp allows is refused, though in bytes it is far from the limit.
	message.MessageID, message.Text = "long-2", strings.Repeat("x", MaxTextRunes+1)
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("a message over WhatsApp's longest was saved")
	}
}

func TestTextBytesLimitMatchesTheSQLCopy(t *testing.T) {
	if strconv.Itoa(MaxTextBytes) != textBytesLimit {
		t.Fatalf("MaxTextBytes = %d but the context queries cap text at %s", MaxTextBytes, textBytesLimit)
	}
}
