package readmodel

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// A reply names the message it quotes by chat, sender and stanza id, as the
// source wrote them: `chat:sender:id`. The source names a person by a phone
// number or by a hidden id (LID) as it likes, and the bridge keeps the id the
// reply gave, so the id may name the sender another way than the quoted
// message was stored under: the quote then finds nothing (C150). resolveReplies
// points each reply of a page at the stored message with the same chat and
// stanza id, whichever way the chat and the sender are named, through the
// source's own map of hidden ids to numbers. A reply whose target is not
// stored stays as it is, and resolves the next time it is read, once the
// target has arrived.

// storedMessageIDs says which of the message ids the chat holds.
func storedMessageIDs(ctx context.Context, txn *sql.Tx, network string, chat chatIdentity, ids []string) (map[string]bool, error) {
	args := []any{network, chat.accountID, chat.portalID, chat.receiverID}
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := txn.QueryContext(ctx, `SELECT DISTINCT message_id FROM local_event
		WHERE network = ? AND account_id = ? AND portal_id = ? AND receiver_id = ?
			AND message_id IN (?`+strings.Repeat(", ?", len(ids)-1)+`)`, args...)
	if err != nil {
		return nil, wrapRead("find the messages replies quote", err)
	}
	found := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, wrapRead("scan a message a reply quotes", err)
		}
		found[id] = true
	}
	return found, wrapRead("find the messages replies quote", rows.Err())
}

// quoteParts splits a WhatsApp message id into its chat, sender and stanza id.
func quoteParts(id string) (chat, sender, stanza string, ok bool) {
	parts := strings.SplitN(id, ":", 3)
	if len(parts) != 3 || parts[0] == "" || parts[1] == "" || parts[2] == "" || parts[0] == "fake" {
		return "", "", "", false
	}
	return parts[0], parts[1], parts[2], true
}

// ghostOf is the ghost id of a phone-number or hidden-id JID ("user@server"), as readLIDMap takes them.
func ghostOf(jid string) (string, bool) {
	user, server, found := strings.Cut(jid, "@")
	switch {
	case !found:
		return "", false
	case server == whatsAppLIDServer:
		return "lid-" + user, true
	case server == whatsAppUserServer:
		return user, true
	}
	return "", false
}

// quoteCandidates are the other ids a reply's quote may be stored under: the chat and the sender, each by its other name.
func quoteCandidates(id string, alternates map[string]string) []string {
	chat, sender, stanza, ok := quoteParts(id)
	if !ok {
		return nil
	}
	chats, senders := []string{chat}, []string{sender}
	if other, known := alternates[chat]; known {
		chats = append(chats, other)
	}
	if other, known := alternates[sender]; known {
		senders = append(senders, other)
	}
	var candidates []string
	for _, c := range chats {
		for _, s := range senders {
			if candidate := c + ":" + s + ":" + stanza; candidate != id {
				candidates = append(candidates, candidate)
			}
		}
	}
	return candidates
}

func resolveReplies(ctx context.Context, txn *sql.Tx, network string, chat chatIdentity, events []Event) error {
	var wanted []string
	seen := map[string]bool{}
	for _, event := range events {
		if event.ReplyTo != nil && !seen[event.ReplyTo.MessageID] {
			seen[event.ReplyTo.MessageID] = true
			wanted = append(wanted, event.ReplyTo.MessageID)
		}
	}
	if len(wanted) == 0 {
		return nil
	}
	stored, err := storedMessageIDs(ctx, txn, network, chat, wanted)
	if err != nil {
		return err
	}
	var missing, people []string
	for _, id := range wanted {
		if stored[id] {
			continue
		}
		if chatPart, sender, _, ok := quoteParts(id); ok {
			missing = append(missing, id)
			for _, jid := range []string{chatPart, sender} {
				if ghost, isUser := ghostOf(jid); isUser {
					people = append(people, ghost)
				}
			}
		}
	}
	if len(missing) == 0 {
		return nil
	}
	var hasMap bool
	if err := txn.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'whatsmeow_lid_map')`).Scan(&hasMap); err != nil {
		return fmt.Errorf("find the WhatsApp LID map: %w", err)
	}
	if !hasMap || len(people) == 0 {
		return nil
	}
	alternates, err := readLIDMap(ctx, txn, people)
	if err != nil {
		return err
	}
	candidates := map[string][]string{}
	var all []string
	for _, id := range missing {
		candidates[id] = quoteCandidates(id, alternates)
		all = append(all, candidates[id]...)
	}
	if len(all) == 0 {
		return nil
	}
	found, err := storedMessageIDs(ctx, txn, network, chat, all)
	if err != nil {
		return err
	}
	resolved := map[string]string{}
	for _, id := range missing {
		for _, candidate := range candidates[id] {
			if found[candidate] {
				resolved[id] = candidate
				break
			}
		}
	}
	for index := range events {
		if events[index].ReplyTo == nil {
			continue
		}
		if target, ok := resolved[events[index].ReplyTo.MessageID]; ok {
			events[index].ReplyTo.MessageID = target
		}
	}
	return nil
}
