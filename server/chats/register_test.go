package chats_test

import (
	"database/sql"
	"errors"
	"slices"
	"testing"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/chats"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/store"
	"telephone.computer/shared/canon"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/templates"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// RegisterChats keeps each chat as its caller's: registering one again keeps its first registration, and another
// person's chat of the same key is theirs.
func TestRegisteringAChatAgainKeepsItsFirstRegistration(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	s := chats.New(f, nil, time.Time{}, nil, nil, nil)
	first := canon.FormatCanonicalID("testnet", "linked", "a", false)
	later := canon.FormatCanonicalID("testnet", "linked", "b", false)
	for _, call := range []struct{ user, canonical string }{{"ana", first}, {"ana", later}, {"ben", later}} {
		token, _, err := disk.SignIn(ctx, f, call.user, apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		as, err := endpoint.Admit(ctx, f, apiv1connect.ChatServiceRegisterChatsProcedure, token)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.RegisterChats(as, apiv1server.RegisterChatsRequest{Chats: []apiv1server.RegisteredChat{
			{ChatKey: chat, CanonicalId: call.canonical},
		}}); err != nil {
			t.Fatal(err)
		}
	}
	var got []string
	if err := f.Read(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, `SELECT owner_id || ' ' || chat_key || ' ' || canonical_id FROM chats`)
		if err != nil {
			return err
		}
		for rows.Next() {
			var row string
			if err := rows.Scan(&row); err != nil {
				return errors.Join(err, rows.Close())
			}
			got = append(got, row)
		}
		return errors.Join(rows.Err(), rows.Close())
	}); err != nil {
		t.Fatal(err)
	}
	slices.Sort(got)
	if want := []string{"ana " + chat + " " + first, "ben " + chat + " " + later}; !slices.Equal(got, want) {
		t.Errorf("the registered chats are %q; want %q", got, want)
	}
}
