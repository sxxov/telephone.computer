package readmodel

import (
	"errors"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func messageIDsOf(events []Event) string {
	ids := make([]string, 0, len(events))
	for _, event := range events {
		ids = append(ids, event.MessageID)
	}
	return strings.Join(ids, ",")
}

func TestReadMessagesFindsMessagesByIDWithTheirNewestPartEditsAndRemovals(t *testing.T) {
	fixture := openReadModelFixture(t)
	chatKey := localmatrix.ChatKey("whatsapp", "owner", "chat-a")
	fixture.save(t, whatsAppMessage("chat-a", "first", "peer", "first", 0))
	part := whatsAppMessage("chat-a", "photo", "peer", "caption", 1)
	part.PartID = "0"
	fixture.save(t, part)
	part.PartID, part.Text = "1", "second part"
	secondPart := fixture.save(t, part)
	gone := fixture.save(t, whatsAppMessage("chat-a", "gone", "peer", "gone soon", 4))
	var goneEvent string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_event WHERE sequence=?`, gone).Scan(&goneEvent); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, localmatrix.InboundRemoval{Network: "whatsapp", AccountID: "owner", PortalID: "chat-a",
		ReceiverID: "owner", MessageID: "gone", MappedEventID: goneEvent}); err != nil {
		t.Fatal(err)
	}
	fixture.save(t, whatsAppMessage("chat-b", "elsewhere", "peer", "other chat", 5))

	found, err := ReadMessages(fixture.ctx, fixture.readers, MessagesQuery{Network: "whatsapp", ChatKey: chatKey,
		MessageIDs: []string{"first", "photo", "gone", "elsewhere", "never-seen"}})
	if err != nil {
		t.Fatal(err)
	}
	if got := messageIDsOf(found.Events); got != "gone,photo,first" {
		t.Fatalf("found %s, want gone,photo,first (newest first; the other chat's and unknown ids absent)", got)
	}
	byID := map[string]Event{}
	for _, event := range found.Events {
		byID[event.MessageID] = event
	}
	if photo := byID["photo"]; photo.Sequence != secondPart || photo.Text != "second part" {
		t.Errorf("a message with two parts answered %+v, want its newest part", photo)
	}
	if removed := byID["gone"]; !removed.Removed || removed.Text != "" {
		t.Errorf("a removed message answered %+v, want it flagged removed without text", removed)
	}

	messenger := localmatrix.InboundMessage{Network: "facebook_messenger", AccountID: "owner", PortalID: "thread", MessageID: "edited",
		SenderID: "peer", SourceTime: baseTime, Text: "before"}
	fixture.save(t, messenger)
	messenger.RevisionID, messenger.Text, messenger.SourceTime = "messenger_ls_edit:1", "after", baseTime.Add(time.Minute)
	messenger.SourceEvidence = &localmatrix.SourceEditEvidence{Family: "messenger_ls_edit", Token: "1"}
	fixture.save(t, messenger)
	edited, err := ReadMessages(fixture.ctx, fixture.readers, MessagesQuery{Network: "facebook_messenger",
		ChatKey: localmatrix.ChatKey("facebook_messenger", "owner", "thread"), MessageIDs: []string{"edited"}})
	if err != nil || len(edited.Events) != 1 || !edited.Events[0].Edited || edited.Events[0].Text != "after" {
		t.Fatalf("an edited message answered %+v, %v, want its latest edit", edited, err)
	}

	none, err := ReadMessages(fixture.ctx, fixture.readers, MessagesQuery{Network: "whatsapp", ChatKey: strings.Repeat("0", 64), MessageIDs: []string{"first"}})
	if err != nil || len(none.Events) != 0 {
		t.Fatalf("an unknown chat answered %+v, %v", none, err)
	}
	if _, err := ReadMessages(fixture.ctx, fixture.readers, MessagesQuery{Network: "whatsapp", ChatKey: chatKey}); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("a lookup of no ids returned %v", err)
	}
}

func TestReadMessagesSeeksTheMessageIndex(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.save(t, whatsAppMessage("chat-a", "a", "peer", "text", 0))
	rows, err := fixture.readers.QueryContext(fixture.ctx, `EXPLAIN QUERY PLAN SELECT `+eventColumns+` FROM local_event AS e
		WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
			AND e.message_id IN (?, ?) AND e.revision_id IN ('', '0')
			AND e.sequence = (SELECT MAX(p.sequence) FROM local_event AS p
				WHERE p.network = e.network AND p.account_id = e.account_id AND p.portal_id = e.portal_id
					AND p.receiver_id = e.receiver_id AND p.message_id = e.message_id AND p.revision_id IN ('', '0'))`,
		"whatsapp", "owner", "chat-a", "owner", "a", "b")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	for _, step := range plan {
		if strings.HasPrefix(step, "SCAN") && strings.Contains(step, "local_event") {
			t.Fatalf("a message lookup scans local_event: %v", plan)
		}
	}
}
