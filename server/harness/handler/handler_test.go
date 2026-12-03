package handler_test

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/authz"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/templates"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

const family = "space-family"

var chat = canon.FormatChatKey("testnet", "ana's linked account", "a")

// seedShared fills f: ana owns family, which is paid for, and assigned chat to it; eve signed in and is in no Space.
func seedShared(ctx context.Context, f *database.File) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		for _, user := range []string{"ana", "eve"} {
			err := q.AddUser(ctx, controldb.AddUserParams{ID: user, Provider: apiv1.Provider_PROVIDER_DEV, Subject: user})
			if err != nil {
				return err
			}
		}
		err := q.AddSpace(ctx, controldb.AddSpaceParams{
			ID: family, Name: "Family", Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE,
		})
		if err != nil {
			return err
		}
		if err := handler.AddMember(ctx, tx, family, "ana", apiv1.Role_ROLE_OWNER, 0); err != nil {
			return err
		}
		// no product code but authz's writes adds an assignment
		if _, err := tx.ExecContext(ctx, "INSERT INTO space_assignments (space_id, owner_id, chat_key, assigned_at) "+
			"VALUES (?, 'ana', ?, 0)", family, chat); err != nil {
			return err
		}
		return q.GrantEntitlement(ctx, family)
	})
}

// Check answers as authz.Check does: the owner of a paid Space reads the memories of her chat assigned to it, as its
// owner, and one who is no member is refused, the chat not shared with them.
func TestCheckAnswersAsAuthzDoes(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	if err := seedShared(ctx, f); err != nil {
		t.Fatal(err)
	}
	r := authz.Resource{Space: family, Owner: "ana", Chat: chat}
	g, err := handler.Check(ctx, f, "ana", authz.ReadMemories, r)
	if err != nil || g.Space() != family || g.Role() != apiv1.Role_ROLE_OWNER || g.SelectAll() {
		t.Errorf("ana's read = %+v, %v; want it granted through %s, as its owner", g, err, family)
	}
	_, err = handler.Check(ctx, f, "eve", authz.ReadMemories, r)
	if connect.CodeOf(err) != connect.CodePermissionDenied || !errors.Is(err, authz.ErrNotShared) {
		t.Errorf("eve's read = %v; want PermissionDenied, %v", err, authz.ErrNotShared)
	}
}

// Spaces shows what authz.ReadSpaces does: ana sees family, paid for with no end, her chat assigned and funded; eve
// sees no Space and is funded nothing.
func TestSpacesShowsAsAuthzDoes(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	if err := seedShared(ctx, f); err != nil {
		t.Fatal(err)
	}
	v, err := handler.ListSpaces(ctx, f, "ana")
	if err != nil || len(v.Spaces) != 1 || v.Spaces[0].GetId() != family || v.Spaces[0].GetEntitlement() == nil ||
		!slices.Equal(v.Spaces[0].GetChats(), []string{chat}) || !slices.Equal(v.Funded.GetKeys(), []string{chat}) ||
		!v.Until.IsZero() {
		t.Errorf("ana sees %+v, %v; want family, paid for with no end, her chat assigned and funded", v, err)
	}
	if v, err := handler.ListSpaces(ctx, f, "eve"); err != nil || len(v.Spaces) != 0 ||
		v.Funded.GetSelectAll() || len(v.Funded.GetKeys()) != 0 {
		t.Errorf("eve sees %+v, %v; want no Space and nothing funded", v, err)
	}
}

// Member refuses a user who is a member already, rather than keep their role and leave the fixture unwritten: ana
// owns family, so adding her again as a member fails, and she still owns it.
func TestMemberRefusesOneWhoIsAMemberAlready(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	if err := seedShared(ctx, f); err != nil {
		t.Fatal(err)
	}
	err := f.Write(ctx, func(tx *sql.Tx) error {
		return handler.AddMember(ctx, tx, family, "ana", apiv1.Role_ROLE_MEMBER, 1)
	})
	if err == nil {
		t.Error("adding ana to family again succeeded; want it refused")
	}
	g, err := handler.Check(ctx, f, "ana", authz.ReadMemories, authz.Resource{Space: family, Owner: "ana", Chat: chat})
	if err != nil || g.Role() != apiv1.Role_ROLE_OWNER {
		t.Errorf("ana's read = %+v, %v; want it granted as the owner she was", g, err)
	}
}
