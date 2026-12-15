package authz_test

import (
	"context"
	"database/sql"
	"maps"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/authz"
	"telephone.computer/server/harness/handler"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// eves is eve's chat, assigned to family once she joins it.
var eves = canon.FormatChatKey("testnet", "eve's account", "eves")

// filterShared is what FilterSharedChats keeps of chats for actor in space, read in one transaction of f.
func filterShared(ctx context.Context, f *database.File, actor, space string, chats map[string][]string) (
	shared map[string][]string, err error,
) {
	err = f.Read(ctx, func(tx *sql.Tx) (err error) {
		shared, err = authz.FilterSharedChats(ctx, tx, actor, space, chats)
		return err
	})
	return shared, err
}

// matchShares reports whether two sets of chats by owner hold the same chats, in any order.
func matchShares(a, b map[string][]string) bool {
	return maps.EqualFunc(a, b, func(x, y []string) bool {
		x, y = slices.Sorted(slices.Values(x)), slices.Sorted(slices.Values(y))
		return slices.Equal(x, y)
	})
}

// A Space shares a chat's memories with an actor by ReadMemories' rule, for every chat asked at once: the actor is a
// member while the Space is paid for, and the chat's owner assigned it there, one by one or by Select All.
func TestASpaceSharesAChatOnlyWhileItsRuleHolds(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	if _, err := fillSpaces(t.Context(), f); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		actor, space string
		chats, want  map[string][]string
	}{
		"a member is shared another's assigned chat, never their unassigned one": {ben, family,
			map[string][]string{ana: {shared, kept}}, map[string][]string{ana: {shared}}},
		"the owner of a chat is shared it as any member is": {ana, family,
			map[string][]string{ana: {shared, kept}}, map[string][]string{ana: {shared}}},
		"one who is no member is shared nothing": {eve, family,
			map[string][]string{ana: {shared}}, map[string][]string{}},
		"Select All shares every chat of its owner's": {ana, work,
			map[string][]string{ana: {shared, kept}}, map[string][]string{ana: {shared, kept}}},
		"a chat is shared through its own Space alone": {ben, family,
			map[string][]string{ben: {bens}}, map[string][]string{}},
		"a Space not paid for shares nothing": {ben, unpaid,
			map[string][]string{ben: {bens}}, map[string][]string{}},
		"a lapsed Space shares nothing": {ben, lapsed,
			map[string][]string{ben: {bens}}, map[string][]string{}},
		"a Space shares no chat of one who is no member": {ana, family,
			map[string][]string{eve: {eves}}, map[string][]string{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := filterShared(t.Context(), f, tc.actor, tc.space, tc.chats)
			if err != nil || !matchShares(got, tc.want) {
				t.Errorf("%s in %s is shared %v of %v, %v; want %v", tc.actor, tc.space, got, tc.chats, err, tc.want)
			}
		})
	}
}

// A member who leaves takes their assignments with them, so the Space shares none of their chats with the members
// left, and nothing at all with them.
func TestADepartedMembersChatsAreSharedNoMore(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	if _, err := fillSpaces(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		if err := handler.AddMember(ctx, tx, family, eve, apiv1.Role_ROLE_MEMBER, 40); err != nil {
			return err
		}
		return handler.AssignChat(ctx, tx, family, eve, eves, 40)
	}); err != nil {
		t.Fatal(err)
	}
	asked := map[string][]string{ana: {shared}, eve: {eves}}
	if got, err := filterShared(ctx, f, ben, family, asked); err != nil || !matchShares(got, asked) {
		t.Fatalf("before eve leaves, ben is shared %v, %v; want %v", got, err, asked)
	}
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "DELETE FROM space_members WHERE space_id = ? AND user_id = ?", family, eve)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if got, err := filterShared(ctx, f, ben, family, asked); err != nil ||
		!matchShares(got, map[string][]string{ana: {shared}}) {
		t.Errorf("once eve left, ben is shared %v, %v; want ana's chat alone", got, err)
	}
	if got, err := filterShared(ctx, f, eve, family, asked); err != nil || len(got) != 0 {
		t.Errorf("once eve left, she is shared %v, %v; want nothing", got, err)
	}
}

// A paid period shares its chats until a millisecond before its end and none from it on, decided at the clock read,
// with no write at the lapse.
func TestALapsedSpaceSharesNothingFromItsEnd(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx, f := t.Context(), control.Open(t)
		workEnds, err := fillSpaces(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		asked := map[string][]string{ana: {kept}}
		time.Sleep(time.Until(workEnds.Add(-time.Millisecond)))
		if got, err := filterShared(ctx, f, ana, work, asked); err != nil || !matchShares(got, asked) {
			t.Errorf("a millisecond before work's end, ana is shared %v, %v; want %v", got, err, asked)
		}
		time.Sleep(time.Millisecond)
		if got, err := filterShared(ctx, f, ana, work, asked); err != nil || len(got) != 0 {
			t.Errorf("at work's end, ana is shared %v, %v; want nothing", got, err)
		}
	})
}

// Space search's candidates are every chat assigned to the Space, one by one or by a member's Select All over the chats
// they registered, of which it keeps what the same decision shares.
func TestListSharedChatsKeepsWhatTheSpaceShares(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	if _, err := fillSpaces(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "INSERT INTO chats (owner_id, chat_key, canonical_id, registered_at) "+
			"VALUES (?, ?, 'canonical-kept', 1)", ana, kept)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		actor, space string
		want         map[string][]string
	}{
		"a member is shared what is assigned one by one":    {ben, family, map[string][]string{ana: {shared}}},
		"Select All adds every chat its owner registered":   {ana, work, map[string][]string{ana: {shared, kept}}},
		"one who is no member is shared nothing":            {eve, family, map[string][]string{}},
		"a lapsed Space's assignments are shared with none": {ben, lapsed, map[string][]string{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var got map[string][]string
			err := f.Read(ctx, func(tx *sql.Tx) (err error) {
				got, err = authz.ListSharedChats(ctx, tx, tc.actor, tc.space)
				return err
			})
			if err != nil || !matchShares(got, tc.want) {
				t.Errorf("%s in %s is shared %v, %v; want %v", tc.actor, tc.space, got, err, tc.want)
			}
		})
	}
}

// A revocation's form of the decision lifts its entitlement clause alone: a Space shares an assigned chat whether or
// not it is paid for, by membership and assignment, and nothing more.
func TestAnAssignedChatIsSharedPaidOrNotByTheRevocationsForm(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	if _, err := fillSpaces(t.Context(), f); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		actor, space string
		chats, want  map[string][]string
	}{
		"a lapsed Space shares its assigned chat": {ben, lapsed,
			map[string][]string{ben: {bens}}, map[string][]string{ben: {bens}}},
		"a Space never paid for shares its assigned chat": {ben, unpaid,
			map[string][]string{ben: {bens}}, map[string][]string{ben: {bens}}},
		"a paid Space shares an assigned chat, never an unassigned one": {ben, family,
			map[string][]string{ana: {shared, kept}}, map[string][]string{ana: {shared}}},
		"Select All shares every chat of its owner's": {ana, work,
			map[string][]string{ana: {shared, kept}}, map[string][]string{ana: {shared, kept}}},
		"one who is no member is shared nothing": {eve, lapsed,
			map[string][]string{ben: {bens}}, map[string][]string{}},
		"a chat is shared through its own Space alone": {ben, lapsed,
			map[string][]string{ana: {shared}}, map[string][]string{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var got map[string][]string
			err := f.Read(t.Context(), func(tx *sql.Tx) (err error) {
				got, err = authz.FilterSharedChatsByAssignment(t.Context(), tx, tc.actor, tc.space, tc.chats)
				return err
			})
			if err != nil || !matchShares(got, tc.want) {
				t.Errorf("%s in %s is assigned %v of %v, %v; want %v", tc.actor, tc.space, got, tc.chats, err, tc.want)
			}
		})
	}
}
