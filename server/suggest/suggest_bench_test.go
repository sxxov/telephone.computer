package suggest_test

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	"telephone.computer/server/harness/handler"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// The Space a grant is measured in: as many members as a Space can hold, each with Select All on over the chats they
// registered, and a row whose options came from two chats of each of some members.
const (
	benchMembers  = 100
	benchChats    = 200
	benchCited    = 10
	benchPerOwner = 2
)

// seedBigSpace fills f with family at benchMembers members, every one's Select All on over benchChats registered chats,
// and one row for key from benchPerOwner chats of each of benchCited members.
func seedBigSpace(b *testing.B, f *database.File) {
	ctx := context.Background()
	cited := map[string][]string{}
	var deps []suggest.Dependency
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		if err := q.AddSpace(ctx, controldb.AddSpaceParams{ID: family, Name: "Family", Plan: apiv1.Plan_PLAN_TEAM,
			Color: apiv1.SpaceColor_SPACE_COLOR_BLUE}); err != nil {
			return err
		}
		for m := range benchMembers {
			user := fmt.Sprintf("user-%03d", m)
			if err := q.AddUser(ctx, controldb.AddUserParams{ID: user, Provider: apiv1.Provider_PROVIDER_DEV,
				Subject: user, CreatedAt: 1}); err != nil {
				return err
			}
			if err := handler.AddMember(ctx, tx, family, user, apiv1.Role_ROLE_MEMBER, int64(m)); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, "UPDATE space_members SET select_all_since = 1 WHERE user_id = ?",
				user); err != nil {
				return err
			}
			for c := range benchChats {
				key := fmt.Sprintf("chat-%03d-%03d", m, c)
				if err := q.RegisterChat(ctx, controldb.RegisterChatParams{OwnerID: user, ChatKey: key,
					CanonicalID: key, RegisteredAt: 1}); err != nil {
					return err
				}
				if m < benchCited && c < benchPerOwner {
					cited[user] = append(cited[user], key)
					deps = append(deps, suggest.Dependency{Chat: suggest.Chat{Owner: user, Key: key}, Memory: key})
				}
			}
		}
		if err := q.GrantEntitlement(ctx, family); err != nil {
			return err
		}
		return suggest.MarkReplyable(ctx, tx, suggest.Chat{Owner: "user-000", Key: "chat-000-000"},
			[]string{key.Target.Message})
	}); err != nil {
		b.Fatal(err)
	}
	k := key
	k.Target.Canonical = "chat-000-000"
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		epochs, err := suggest.ReadEpochs(ctx, tx, k.Target, cited)
		if err != nil {
			return err
		}
		wrote, err := suggest.Put(ctx, tx, "user-000", suggest.Entry{Key: k,
			TargetChat: suggest.Chat{Owner: "user-000", Key: k.Target.Canonical}, Generation: time.UnixMilli(1),
			Epochs: epochs, Dependencies: deps, Options: []suggest.Option{{Text: sensitive.NewText("yes")}}}, time.UnixMilli(2))
		if err == nil && !wrote {
			b.Fatal("the row was not written")
		}
		return err
	}); err != nil {
		b.Fatal(err)
	}
}

// What Find costs, with its grant decided over the row's own chats: the read, the row's chats, the actor's funding and
// each cited owner's.
func BenchmarkFindDecidesTheGrantOverItsRowsChats(b *testing.B) {
	f := control.Open(b)
	seedBigSpace(b, f)
	k := key
	k.Target.Canonical = "chat-000-000"
	for b.Loop() {
		if err := f.Read(context.Background(), func(tx *sql.Tx) error {
			_, ok, err := suggest.Find(context.Background(), tx, "user-050", k)
			if err == nil && !ok {
				b.Fatal("Find missed")
			}
			return err
		}); err != nil {
			b.Fatal(err)
		}
	}
}
