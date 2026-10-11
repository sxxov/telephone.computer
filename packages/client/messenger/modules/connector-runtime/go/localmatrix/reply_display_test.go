package localmatrix

import (
	"testing"
	"time"
)

func TestReadReplyDisplayUsesCurrentMappedMessageOutsideRecentPages(t *testing.T) {
	fixture := newSendStatusFixture(t)
	_, messageID := fixture.addCanonicalRevision(t, "reply-display-offpage")
	part := ""

	display, err := fixture.store.ReadReplyDisplay(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), messageID, &part, "current-revision", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if display.Kind != "observed" || display.Message == nil || display.Message.RevisionID != "current-revision" || display.Message.Text != "current edited body" || !display.CanReply {
		t.Fatalf("display did not resolve current mapped message independently of a recent page: %+v", display)
	}
}

func TestReadReplyDisplayRequiresCurrentUnambiguousLocalTarget(t *testing.T) {
	t.Run("unmapped local observation is visible but cannot be replied to", func(t *testing.T) {
		fixture := newSendStatusFixture(t)
		messageID := "local-only-reply-target"
		if _, err := fixture.store.SaveInbound(fixture.ctx, InboundMessage{
			Network: "whatsapp", AccountID: string(fixture.portal.Receiver), PortalID: string(fixture.portal.ID),
			ReceiverID: string(fixture.portal.Receiver), MessageID: messageID, RevisionID: "0", SenderID: "peer",
			SourceTime: time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC), Text: "locally observed",
		}); err != nil {
			t.Fatal(err)
		}
		display, err := fixture.store.ReadReplyDisplay(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), messageID, nil, "", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		if display.Kind != "observed" || display.Message == nil || display.Message.Text != "locally observed" || display.CanReply {
			t.Fatalf("unmapped local target had unexpected display: %+v", display)
		}
	})

	t.Run("nil part is unavailable when local message has multiple parts", func(t *testing.T) {
		fixture := newSendStatusFixture(t)
		_, messageID := fixture.addCanonicalRevision(t, "reply-display-ambiguous")
		if _, err := fixture.store.SaveInbound(fixture.ctx, InboundMessage{
			Network: "whatsapp", AccountID: string(fixture.portal.Receiver), PortalID: string(fixture.portal.ID),
			ReceiverID: string(fixture.portal.Receiver), MessageID: messageID, PartID: "second", RevisionID: "0", SenderID: "owner",
			SourceTime: time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC), Text: "second part",
		}); err != nil {
			t.Fatal(err)
		}
		display, err := fixture.store.ReadReplyDisplay(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), messageID, nil, "", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		if display.Kind != "unavailable" || display.Message != nil || display.CanReply {
			t.Fatalf("ambiguous target was resolved: %+v", display)
		}
	})

	t.Run("removed source is unavailable", func(t *testing.T) {
		fixture := newSendStatusFixture(t)
		eventID, messageID := fixture.addCanonicalRevision(t, "reply-display-removed")
		if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
			Network: "whatsapp", AccountID: string(fixture.portal.Receiver), PortalID: string(fixture.portal.ID),
			ReceiverID: string(fixture.portal.Receiver), MessageID: messageID, MappedEventID: eventID,
		}); err != nil {
			t.Fatal(err)
		}
		part := ""
		display, err := fixture.store.ReadReplyDisplay(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), messageID, &part, "", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		if display.Kind != "unavailable" || display.Message != nil || display.CanReply {
			t.Fatalf("removed target remained replyable: %+v", display)
		}
	})

	t.Run("omitted revision reads current while stale explicit revision is unavailable", func(t *testing.T) {
		fixture := newSendStatusFixture(t)
		_, messageID := fixture.addCanonicalRevision(t, "reply-display-revision")
		part := ""
		current, err := fixture.store.ReadReplyDisplay(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), messageID, &part, "", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		if current.Kind != "observed" || current.Message == nil || current.Message.RevisionID != "current-revision" {
			t.Fatalf("omitted revision did not select current message: %+v", current)
		}
		stale, err := fixture.store.ReadReplyDisplay(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), messageID, &part, "0", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		if stale.Kind != "unavailable" || stale.Message != nil || stale.CanReply {
			t.Fatalf("stale explicit revision resolved: %+v", stale)
		}
	})
}

func TestReadReplyDisplayRequiresExactAcceptedUnboundSend(t *testing.T) {
	tests := []struct {
		name           string
		started        bool
		outcomeUnknown bool
		wrongLineage   bool
		otherChat      bool
		boundEcho      bool
		mismatchedID   bool
		wantKind       string
	}{
		{name: "source confirmed and started", started: true, wantKind: "accepted_local_send"},
		{name: "not started", wantKind: "unavailable"},
		{name: "outcome unknown", started: true, outcomeUnknown: true, wantKind: "unavailable"},
		{name: "wrong lineage", started: true, wrongLineage: true, wantKind: "unavailable"},
		{name: "another chat", started: true, otherChat: true, wantKind: "unavailable"},
		{name: "echo already bound", started: true, boundEcho: true, wantKind: "unavailable"},
		{name: "requested quote ID does not match retained aliases", started: true, mismatchedID: true, wantKind: "unavailable"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			fixture := newSendStatusFixture(t)
			command := testSendCommand(string(fixture.portal.Receiver), "reply-display-"+test.name)
			command.PortalID = string(fixture.portal.ID)
			if test.otherChat {
				command.PortalID = "another-chat"
			}
			rawID := "reply-display-raw-" + test.name
			record, _, err := fixture.store.ClaimLinkedSend(fixture.ctx, command, rawID, "$"+command.CommandID, legacyLinkEpoch)
			if err != nil {
				t.Fatal(err)
			}
			if test.started {
				if _, err := fixture.store.BeginSendDispatch(fixture.ctx, command.AccountID, command.CommandID, rawID); err != nil {
					t.Fatal(err)
				}
				if test.outcomeUnknown {
					if _, err := fixture.store.SetLinkedSendStatus(fixture.ctx, record, legacyLinkEpoch, SendOutcomeUnknown, true); err != nil {
						t.Fatal(err)
					}
				} else {
					confirmed, err := fixture.store.SetLinkedSendStatus(fixture.ctx, record, legacyLinkEpoch, SendSourceConfirmed, true)
					if err != nil {
						t.Fatal(err)
					}
					record = confirmed
				}
			}
			if test.wrongLineage {
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_send_outbox SET send_link_epoch=? WHERE account_id=? AND command_id=?`, "111111111111111111111111111111111111111111111111", record.Command.AccountID, record.Command.CommandID); err != nil {
					t.Fatal(err)
				}
			}
			if test.boundEcho {
				eventID, err := fixture.store.SaveInbound(fixture.ctx, InboundMessage{
					Network: "whatsapp", AccountID: string(fixture.portal.Receiver), PortalID: string(fixture.portal.ID),
					ReceiverID: string(fixture.portal.Receiver), MessageID: "already-bound-echo-target", RevisionID: "0", SenderID: "peer",
					SourceTime: time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC), Text: "existing source event",
				})
				if err != nil {
					t.Fatal(err)
				}
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_send_outbox SET echo_event_id=? WHERE account_id=? AND command_id=?`, eventID, record.Command.AccountID, record.Command.CommandID); err != nil {
					t.Fatal(err)
				}
			}
			messageID := "retained-pn-id"
			if test.mismatchedID {
				messageID = "unrelated-quote-id"
			}
			display, err := fixture.store.ReadReplyDisplay(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), messageID, nil, "", rawID, []string{"retained-pn-id", "retained-lid-id"})
			if err != nil {
				t.Fatal(err)
			}
			if display.Kind != test.wantKind {
				t.Fatalf("kind=%q, want %q: %+v", display.Kind, test.wantKind, display)
			}
			if test.wantKind == "accepted_local_send" && (display.CommandID != command.CommandID || display.Text != command.Text || display.Message != nil || display.CanReply) {
				t.Fatalf("accepted local send exposed unexpected fields: %+v", display)
			}
		})
	}
}
