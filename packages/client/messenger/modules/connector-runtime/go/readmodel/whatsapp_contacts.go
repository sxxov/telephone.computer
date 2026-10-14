package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// whatsAppPerson is one WhatsApp user's names as whatsmeow stores them, kept
// apart: the name the user saved (full, else first), the business name, the
// name the person set (push name), and their number when known.
type whatsAppPerson struct {
	saved, business, push, phone string
}

type whatsAppContact struct {
	first, full, push, business string
}

const (
	whatsAppUserServer = "s.whatsapp.net"
	whatsAppLIDServer  = "lid"
)

// whatsAppJID is the JID whatsmeow keys a ghost's contact by, as
// mautrix-whatsapp's waid.ParseUserID reads ghost ids.
func whatsAppJID(userID string) (user, server string) {
	switch {
	case strings.HasPrefix(userID, "lid-"):
		return strings.TrimPrefix(userID, "lid-"), whatsAppLIDServer
	case strings.HasPrefix(userID, "bot-"):
		return strings.TrimPrefix(userID, "bot-"), "bot"
	}
	return userID, whatsAppUserServer
}

// readWhatsAppPeople reads the names of WhatsApp ghosts from whatsmeow's
// tables in this database, merged as mautrix-whatsapp v0.2609.0 merges them
// for its name template (contactToUserInfo): a person's phone-number and
// hidden (LID) JIDs share one record, a saved name comes from the
// phone-number contact only, and the phone-number contact's push and
// business names win a conflict. Every linked account's contacts count; the
// first account (by JID) with a name gives it. stored is false when the
// device has no whatsmeow store.
func readWhatsAppPeople(ctx context.Context, txn *sql.Tx, ids []string) (map[string]whatsAppPerson, bool, error) {
	var stored bool
	err := txn.QueryRowContext(ctx, `SELECT COUNT(*) = 3 FROM sqlite_master WHERE type = 'table'
		AND name IN ('whatsmeow_device', 'whatsmeow_contacts', 'whatsmeow_lid_map')`).Scan(&stored)
	if err != nil || !stored {
		return nil, false, wrapRead("find the WhatsApp contact store", err)
	}
	alternates, err := readLIDMap(ctx, txn, ids)
	if err != nil {
		return nil, false, err
	}
	jids := make([]string, 0, 2*len(ids))
	for _, id := range ids {
		user, server := whatsAppJID(id)
		jids = append(jids, user+"@"+server)
		if alternate, ok := alternates[user+"@"+server]; ok {
			jids = append(jids, alternate)
		}
	}
	contacts, err := readWhatsAppContacts(ctx, txn, jids)
	if err != nil {
		return nil, false, err
	}
	people := make(map[string]whatsAppPerson, len(ids))
	for _, id := range ids {
		user, server := whatsAppJID(id)
		people[id] = mergeWhatsAppPerson(user, server, alternates[user+"@"+server], contacts)
	}
	return people, true, nil
}

func mergeWhatsAppPerson(user, server, alternate string, contacts map[string]whatsAppContact) whatsAppPerson {
	own, extra := contacts[user+"@"+server], contacts[alternate]
	alternateUser, alternateIsPhone := strings.CutSuffix(alternate, "@"+whatsAppUserServer)
	if alternateIsPhone {
		own.first, own.full = firstOf(own.first, extra.first), firstOf(own.full, extra.full)
	}
	own.push = mergeAlternate(own.push, extra.push, alternateIsPhone)
	own.business = mergeAlternate(own.business, extra.business, alternateIsPhone)
	person := whatsAppPerson{saved: firstOf(own.full, own.first), business: own.business, push: own.push}
	switch {
	case server == whatsAppUserServer:
		person.phone = "+" + user
	case alternateIsPhone:
		person.phone = "+" + alternateUser
	}
	return person
}

// mergeAlternate keeps the own JID's name unless it has none, or the other
// JID is the phone-number one and names the person differently.
func mergeAlternate(own, extra string, extraIsPhone bool) string {
	if own == "" || (extra != "" && extraIsPhone) {
		return firstOf(extra, own)
	}
	return own
}

func firstOf(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

// readLIDMap finds the other JID of each phone-number and LID JID among ids.
func readLIDMap(ctx context.Context, txn *sql.Tx, ids []string) (map[string]string, error) {
	var lids, phones []any
	for _, id := range ids {
		switch user, server := whatsAppJID(id); server {
		case whatsAppLIDServer:
			lids = append(lids, user)
		case whatsAppUserServer:
			phones = append(phones, user)
		}
	}
	var clauses []string
	if len(lids) > 0 {
		clauses = append(clauses, `SELECT lid, pn FROM whatsmeow_lid_map WHERE lid IN (?`+strings.Repeat(", ?", len(lids)-1)+`)`)
	}
	if len(phones) > 0 {
		clauses = append(clauses, `SELECT lid, pn FROM whatsmeow_lid_map WHERE pn IN (?`+strings.Repeat(", ?", len(phones)-1)+`)`)
	}
	alternates := map[string]string{}
	if len(clauses) == 0 {
		return alternates, nil
	}
	rows, err := txn.QueryContext(ctx, strings.Join(clauses, " UNION ALL "), append(lids, phones...)...)
	if err != nil {
		return nil, wrapRead("read the WhatsApp LID map", err)
	}
	for rows.Next() {
		var lid, phone string
		if err := rows.Scan(&lid, &phone); err != nil {
			return nil, errors.Join(wrapRead("scan the WhatsApp LID map", err), rows.Close())
		}
		alternates[lid+"@"+whatsAppLIDServer] = phone + "@" + whatsAppUserServer
		alternates[phone+"@"+whatsAppUserServer] = lid + "@" + whatsAppLIDServer
	}
	return alternates, wrapRead("read the WhatsApp LID map", errors.Join(rows.Err(), rows.Close()))
}

// readWhatsAppContacts reads each JID's contact across the linked accounts,
// by whatsmeow's (our_jid, their_jid) key.
func readWhatsAppContacts(ctx context.Context, txn *sql.Tx, jids []string) (map[string]whatsAppContact, error) {
	args := make([]any, 0, len(jids))
	for _, jid := range jids {
		args = append(args, jid)
	}
	rows, err := txn.QueryContext(ctx, `SELECT their_jid, COALESCE(first_name, ''), COALESCE(full_name, ''),
			COALESCE(push_name, ''), COALESCE(business_name, '')
		FROM whatsmeow_contacts WHERE our_jid IN (SELECT jid FROM whatsmeow_device)
			AND their_jid IN (?`+strings.Repeat(", ?", len(args)-1)+`) ORDER BY our_jid`, args...)
	if err != nil {
		return nil, wrapRead("read WhatsApp contacts", err)
	}
	contacts := make(map[string]whatsAppContact, len(jids))
	for rows.Next() {
		var jid string
		var row whatsAppContact
		if err := rows.Scan(&jid, &row.first, &row.full, &row.push, &row.business); err != nil {
			return nil, errors.Join(wrapRead("scan a WhatsApp contact", err), rows.Close())
		}
		merged := contacts[jid]
		merged.first, merged.full = firstOf(merged.first, row.first), firstOf(merged.full, row.full)
		merged.push, merged.business = firstOf(merged.push, row.push), firstOf(merged.business, row.business)
		contacts[jid] = merged
	}
	return contacts, wrapRead("read WhatsApp contacts", errors.Join(rows.Err(), rows.Close()))
}

func wrapRead(what string, err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("%s: %w", what, err)
}
