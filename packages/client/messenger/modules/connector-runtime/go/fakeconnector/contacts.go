//go:build fakeconnector

package fakeconnector

import (
	"context"
	"fmt"
	"strings"
)

// whatsmeowTables are the columns of whatsmeow's store that the read model
// reads: the fake has no whatsmeow, so it keeps its people where WhatsApp's
// store would, and the app names them the way it names real ones.
const whatsmeowTables = `
	CREATE TABLE IF NOT EXISTS whatsmeow_device (jid TEXT PRIMARY KEY);
	CREATE TABLE IF NOT EXISTS whatsmeow_contacts (our_jid TEXT, their_jid TEXT, first_name TEXT, full_name TEXT,
		push_name TEXT, business_name TEXT, redacted_phone TEXT, PRIMARY KEY (our_jid, their_jid));
	CREATE TABLE IF NOT EXISTS whatsmeow_lid_map (lid TEXT PRIMARY KEY, pn TEXT UNIQUE NOT NULL);`

// storeContacts writes the script's people as whatsmeow stores them before
// the bridge hears of them: a saved name on the phone-number contact, the
// push name on the LID contact, and the LID map when the number is known.
func (source *client) storeContacts(ctx context.Context) error {
	db := source.network.bridge.DB
	device := fmt.Sprintf("%s:1@s.whatsapp.net", source.login.ID)
	if _, err := db.Exec(ctx, whatsmeowTables); err != nil {
		return fmt.Errorf("create the fake contact store: %w", err)
	}
	if _, err := db.Exec(ctx, `INSERT OR IGNORE INTO whatsmeow_device(jid) VALUES ($1)`, device); err != nil {
		return fmt.Errorf("store the fake device: %w", err)
	}
	seen := map[string]bool{}
	for _, item := range script {
		for _, who := range item.people {
			if seen[string(who.id)] {
				continue
			}
			seen[string(who.id)] = true
			if err := storeContact(ctx, source, device, who); err != nil {
				return err
			}
		}
	}
	return nil
}

func storeContact(ctx context.Context, source *client, device string, who person) error {
	db := source.network.bridge.DB
	lid := strings.TrimPrefix(string(who.id), "lid-")
	_, err := db.Exec(ctx, `INSERT INTO whatsmeow_contacts(our_jid, their_jid, push_name) VALUES ($1, $2, $3)
		ON CONFLICT (our_jid, their_jid) DO UPDATE SET push_name = excluded.push_name`, device, lid+"@lid", who.push)
	if err != nil || who.phone == "" {
		return wrap("store a fake contact", err)
	}
	number := strings.TrimPrefix(who.phone, "+")
	if _, err := db.Exec(ctx, `INSERT OR REPLACE INTO whatsmeow_lid_map(lid, pn) VALUES ($1, $2)`, lid, number); err != nil {
		return wrap("store a fake number", err)
	}
	_, err = db.Exec(ctx, `INSERT INTO whatsmeow_contacts(our_jid, their_jid, full_name) VALUES ($1, $2, $3)
		ON CONFLICT (our_jid, their_jid) DO UPDATE SET full_name = excluded.full_name`, device, number+"@s.whatsapp.net", who.saved)
	return wrap("store a fake saved name", err)
}

func wrap(what string, err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("%s: %w", what, err)
}
