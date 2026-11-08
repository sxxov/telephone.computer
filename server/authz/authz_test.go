package authz_test

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/authz"
	"telephone.computer/server/authz/authztest"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/store/storetest"
	"telephone.computer/shared/chatkey"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/sqltx"
)

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

// The tests' users, Spaces and chats.
const (
	ana, ben, eve        = "user-ana", "user-ben", "user-eve"
	family, work, unpaid = "space-family", "space-work", "space-unpaid"
	lapsed               = "space-lapsed"
)

var (
	shared = chatkey.Of("testnet", "ana's login", "shared") // ana's, assigned to family at 20 and to work at 10
	kept   = chatkey.Of("testnet", "ana's login", "kept")   // ana's, assigned nowhere
	bens   = chatkey.Of("testnet", "ben's login", "bens")   // ben's, assigned to unpaid and lapsed alone
)

// workPaidFor is how long work is paid for from when spaces fills the file.
const workPaidFor = 24 * time.Hour

// spaces fills f: ana owns family, which ben joined, and work, paid for workPaidFor from now, where her Select All has
// been on since 30; ben owns unpaid, which is not paid for, and lapsed, whose paid period ended an hour ago. eve signed
// in and is in no Space. It returns when work's paid period ends, to the millisecond control.db keeps.
func spaces(ctx context.Context, f *sqltx.File) (workEnds time.Time, err error) {
	start := time.Now()
	err = f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		for i, user := range []string{ana, ben, eve} {
			if err := q.AddUser(ctx, controldb.AddUserParams{
				ID: user, Provider: apiv1.Provider_PROVIDER_DEV, Subject: user, CreatedAt: int64(i),
			}); err != nil {
				return err
			}
		}
		members := []struct {
			space, user string
			role        apiv1.Role
		}{
			{family, ana, apiv1.Role_ROLE_OWNER}, {family, ben, apiv1.Role_ROLE_MEMBER},
			{work, ana, apiv1.Role_ROLE_OWNER}, {unpaid, ben, apiv1.Role_ROLE_OWNER}, {lapsed, ben, apiv1.Role_ROLE_OWNER},
		}
		for i, m := range members {
			if m.role == apiv1.Role_ROLE_OWNER {
				if err := q.AddSpace(ctx, controldb.AddSpaceParams{
					ID: m.space, Name: m.space, Plan: apiv1.Plan_PLAN_TEAM, CreatedAt: int64(i),
				}); err != nil {
					return err
				}
			}
			if err := q.AddMember(ctx, controldb.AddMemberParams{
				SpaceID: m.space, UserID: m.user, Role: m.role, JoinedAt: int64(i),
			}); err != nil {
				return err
			}
		}
		for _, a := range []controldb.AssignChatParams{
			{SpaceID: family, OwnerID: ana, ChatKey: shared, AssignedAt: 20},
			{SpaceID: work, OwnerID: ana, ChatKey: shared, AssignedAt: 10},
			{SpaceID: unpaid, OwnerID: ben, ChatKey: bens, AssignedAt: 10},
			{SpaceID: lapsed, OwnerID: ben, ChatKey: bens, AssignedAt: 10},
		} {
			if _, err := q.AssignChat(ctx, a); err != nil {
				return err
			}
		}
		if _, err := q.SelectAllOn(ctx, controldb.SelectAllOnParams{SpaceID: work, UserID: ana, Since: 30}); err != nil {
			return err
		}
		return q.GrantEntitlement(ctx, family)
	})
	if err != nil {
		return time.Time{}, err
	}
	workEnds = time.UnixMilli(start.Add(workPaidFor).UnixMilli())
	return workEnds, errors.Join(
		storetest.PaidUntil(ctx, f, lapsed, start.Add(-time.Hour)), storetest.PaidUntil(ctx, f, work, workEnds))
}

// Each action is admitted exactly when its rule holds, with the Grant it acts through, and refused otherwise with the
// code and reason the rule names, quoting nothing of what it was asked.
func TestCheckAdmitsEachActionOnlyWhenItsRuleHolds(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	if _, err := spaces(t.Context(), f); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		actor  string
		action authz.Action
		r      authz.Resource
		want   authz.Grant
		code   connect.Code
		why    error
	}{
		"the owner reads her chat assigned one by one": {ana, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: shared},
			authz.Grant{Space: family, Role: apiv1.Role_ROLE_OWNER}, 0, nil},
		"a member reads another's assigned chat": {ben, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: shared},
			authz.Grant{Space: family, Role: apiv1.Role_ROLE_MEMBER}, 0, nil},
		"a member is refused another's unassigned chat": {ben, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: kept},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
		"Select All shares every chat of its owner's": {ana, authz.ReadMemories, authz.Resource{Space: work, Owner: ana, Chat: kept},
			authz.Grant{Space: work, Role: apiv1.Role_ROLE_OWNER, SelectAll: true}, 0, nil},
		"one who is no member reads nothing": {eve, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: shared},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
		"a chat is read through its owner's Space alone": {ben, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: bens},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
		"an assignment shares a chat through its own Space alone": {ana, authz.ReadMemories, authz.Resource{Space: family, Owner: ben, Chat: bens},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
		"a Space not paid for shares nothing": {ben, authz.ReadMemories, authz.Resource{Space: unpaid, Owner: ben, Chat: bens},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
		"a lapsed Space shares nothing": {ben, authz.ReadMemories, authz.Resource{Space: lapsed, Owner: ben, Chat: bens},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
		"a chat is processed for the paid Space it was assigned to first": {ana, authz.Process, authz.Resource{Chat: shared},
			authz.Grant{Space: work, Role: apiv1.Role_ROLE_OWNER, SelectAll: true}, 0, nil},
		"Select All funds a chat assigned nowhere else": {ana, authz.Process, authz.Resource{Chat: kept},
			authz.Grant{Space: work, Role: apiv1.Role_ROLE_OWNER, SelectAll: true}, 0, nil},
		"a chat in no paid Space is not processed": {ben, authz.Process, authz.Resource{Chat: bens},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotFunded},
		"a chat assigned nowhere is not processed": {eve, authz.Process, authz.Resource{Chat: kept},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotFunded},
		"a new id may be created": {eve, authz.Create, authz.Resource{Space: "space-new"},
			authz.Grant{Space: "space-new"}, 0, nil},
		"its owner may create a Space again": {ana, authz.Create, authz.Resource{Space: family},
			authz.Grant{Space: family, Role: apiv1.Role_ROLE_OWNER}, 0, nil},
		"a member may not create its Space again": {ben, authz.Create, authz.Resource{Space: family},
			authz.Grant{}, connect.CodeAlreadyExists, authz.ErrSpaceTaken},
		"another's Space id is taken": {eve, authz.Create, authz.Resource{Space: family},
			authz.Grant{}, connect.CodeAlreadyExists, authz.ErrSpaceTaken},
		"a member assigns": {ben, authz.Assign, authz.Resource{Space: family},
			authz.Grant{Space: family, Role: apiv1.Role_ROLE_MEMBER}, 0, nil},
		"one who is no member does not assign": {eve, authz.Assign, authz.Resource{Space: family},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotMember},
		"a Space that does not exist is one the actor is no member of": {eve, authz.Assign, authz.Resource{Space: "space-none"},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotMember},
		"a member sets Select All, and sees it": {ana, authz.SetSelectAll, authz.Resource{Space: work},
			authz.Grant{Space: work, Role: apiv1.Role_ROLE_OWNER, SelectAll: true}, 0, nil},
		"one who is no member does not set Select All": {eve, authz.SetSelectAll, authz.Resource{Space: work},
			authz.Grant{}, connect.CodePermissionDenied, authz.ErrNotMember},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := authztest.Check(t.Context(), f, tc.actor, tc.action, tc.r)
			if tc.why == nil {
				if err != nil || decided(got) != tc.want {
					t.Fatalf("Check = %+v, %v; want %+v", got, err, tc.want)
				}
				return
			}
			if connect.CodeOf(err) != tc.code || !errors.Is(err, tc.why) {
				t.Fatalf("Check = %+v, %v; want %v, %v", got, err, tc.code, tc.why)
			}
			for _, quoted := range []string{tc.actor, tc.r.Space, tc.r.Owner, tc.r.Chat} {
				if quoted != "" && strings.Contains(err.Error(), quoted) {
					t.Errorf("the refusal quotes %q: %v", quoted, err)
				}
			}
		})
	}
}

// What a user's Spaces fund now: Select All as Select All, not as a list; never a chat of a Space not paid for, or
// whose period has ended. The earliest end it counts is the soonest a paid Space of theirs lapses.
func TestSpacesFundsWhatPaidSpacesAssignNow(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	workEnds, err := spaces(t.Context(), f)
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		user      string
		selectAll bool
		keys      []string
		until     time.Time
	}{
		"Select All is funded as Select All, not as a list":        {ana, true, nil, workEnds},
		"a Space not paid for, or lapsed, funds none of its chats": {ben, false, nil, time.Time{}},
		"one in no Space is funded nothing":                        {eve, false, nil, time.Time{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			v, err := authztest.Spaces(t.Context(), f, tc.user)
			if err != nil || v.Funded.GetSelectAll() != tc.selectAll || !slices.Equal(v.Funded.GetKeys(), tc.keys) ||
				!v.Until.Equal(tc.until) {
				t.Errorf("%s's Spaces fund %v until %v, %v; want Select All %v, keys %q, until %v", tc.user,
					v.Funded, v.Until, err, tc.selectAll, tc.keys, tc.until)
			}
		})
	}
}

// A paid period holds until a millisecond before its end, and not from it on, for every decision and view alike.
// While it holds, work's Select All funds processing ana's kept chat and shares its memories, her shared chat is
// processed for work, where it was assigned first, and Spaces shows work paid for, funding Select All, ending then.
// From its end, her shared chat is processed for family, and Spaces funds the chats she assigned there one by one.
func TestAPaidPeriodHoldsUntilItsEnd(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx, f := t.Context(), control.Open(t)
		workEnds, err := spaces(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		for _, step := range []struct {
			name string
			at   time.Duration // from work's end
			paid bool
		}{
			{"a millisecond before the end", -time.Millisecond, true},
			{"at the end", 0, false},
			{"a millisecond after it", time.Millisecond, false},
		} {
			time.Sleep(time.Until(workEnds.Add(step.at)))
			g, err := authztest.Check(ctx, f, ana, authz.Process, authz.Resource{Chat: kept})
			if (err == nil) != step.paid || err != nil && !errors.Is(err, authz.ErrNotFunded) ||
				step.paid && g.Space != work {
				t.Errorf("%s, processing ana's kept chat: %+v, %v; want it funded by work: %v", step.name, g, err,
					step.paid)
			}
			read := authz.Resource{Space: work, Owner: ana, Chat: kept}
			_, err = authztest.Check(ctx, f, ana, authz.ReadMemories, read)
			if (err == nil) != step.paid || err != nil && !errors.Is(err, authz.ErrNotShared) {
				t.Errorf("%s, reading ana's kept chat through work: %v; want it shared: %v", step.name, err, step.paid)
			}
			want, keys, until := family, []string{shared}, time.Time{}
			if step.paid {
				want, keys, until = work, nil, workEnds
			}
			if g, err := authztest.Check(ctx, f, ana, authz.Process, authz.Resource{Chat: shared}); err != nil ||
				g.Space != want {
				t.Errorf("%s, processing ana's shared chat: %+v, %v; want it funded by %s", step.name, g, err, want)
			}
			v, err := authztest.Spaces(ctx, f, ana)
			if err != nil || len(v.Spaces) != 2 || (v.Spaces[1].GetEntitlement() != nil) != step.paid ||
				v.Funded.GetSelectAll() != step.paid || !slices.Equal(v.Funded.GetKeys(), keys) || !v.Until.Equal(until) {
				t.Errorf("%s, ana sees %+v, %v; want work paid for, funding Select All, ending at %v: %v; else keys %q",
					step.name, v, err, workEnds, step.paid, keys)
			}
		}
	})
}

// decided is what g grants, without the instant Check decided at, which a test on the real clock cannot know.
func decided(g authz.Grant) authz.Grant {
	return authz.Grant{Space: g.Space, Role: g.Role, SelectAll: g.SelectAll}
}

// Check and Spaces each read the clock themselves, and say the instant they read: an hour into the bubble, the
// present. A refusal grants nothing, at no instant.
func TestADecisionSaysTheInstantItWasMadeAt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx, f := t.Context(), control.Open(t)
		if _, err := spaces(ctx, f); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Hour)
		if g, err := authztest.Check(ctx, f, ana, authz.Process, authz.Resource{Chat: kept}); err != nil ||
			!g.At().Equal(time.Now()) {
			t.Errorf("Check granted %+v at %v, %v; want it granted at the present, %v", g, g.At(), err, time.Now())
		}
		if g, err := authztest.Check(ctx, f, eve, authz.Process, authz.Resource{Chat: kept}); err == nil ||
			!g.At().IsZero() {
			t.Errorf("Check answered eve %+v at %v, %v; want a refusal, at no instant", g, g.At(), err)
		}
		if v, err := authztest.Spaces(ctx, f, ana); err != nil || !v.At.Equal(time.Now()) {
			t.Errorf("Spaces showed ana her view at %v, %v; want the present, %v", v.At, err, time.Now())
		}
	})
}

// A chat assigned one by one funds only the chat it names, even with an empty key: it never stands for its owner's
// Select All, so it shares none of their other chats (C12). ben's Select All is off in family, which is paid for.
func TestAnAssignmentFundsOnlyItsChat(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	if _, err := spaces(ctx, f); err != nil {
		t.Fatal(err)
	}
	// no product code writes an empty chat key: requests' chat keys are 64 hex digits
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		_, err := controldb.New(tx).AssignChat(ctx, controldb.AssignChatParams{
			SpaceID: family, OwnerID: ben, ChatKey: "", AssignedAt: 5,
		})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := authztest.Check(ctx, f, ben, authz.Process, authz.Resource{Chat: bens}); !errors.Is(err,
		authz.ErrNotFunded) {
		t.Errorf("processing ben's chat assigned to no paid Space: %v; want %v", err, authz.ErrNotFunded)
	}
	r := authz.Resource{Space: family, Owner: ben, Chat: bens}
	if _, err := authztest.Check(ctx, f, ana, authz.ReadMemories, r); !errors.Is(err, authz.ErrNotShared) {
		t.Errorf("ana reading ben's chat through family: %v; want %v", err, authz.ErrNotShared)
	}
	if v, err := authztest.Spaces(ctx, f, ben); err != nil || v.Funded.GetSelectAll() ||
		slices.Contains(v.Funded.GetKeys(), bens) {
		t.Errorf("ben's Spaces fund %v, %v; want only the empty key, never Select All", v.Funded, err)
	}
}

// What a user sees of their Spaces: each, oldest first, with every member, their own role and Select All, how long it
// is paid for while it is, and only their own chats assigned one by one.
func TestSpacesShowsAUserTheirOwn(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	workEnds, err := spaces(t.Context(), f)
	if err != nil {
		t.Fatal(err)
	}
	view := func(user string) ([]*apiv1.Space, error) {
		v, err := authztest.Spaces(t.Context(), f, user)
		return v.Spaces, err
	}
	bensView, err := view(ben)
	if err != nil {
		t.Fatal(err)
	}
	if len(bensView) != 3 || bensView[0].GetId() != family || bensView[1].GetId() != unpaid || bensView[2].GetId() != lapsed {
		t.Fatalf("ben sees %v, want family, unpaid and lapsed, oldest first", bensView)
	}
	fam := bensView[0]
	if fam.GetRole() != apiv1.Role_ROLE_MEMBER || len(fam.GetMembers()) != 2 ||
		fam.GetMembers()[0].GetUserId() != ana || fam.GetMembers()[0].GetRole() != apiv1.Role_ROLE_OWNER ||
		fam.GetMembers()[1].GetUserId() != ben || len(fam.GetChats()) != 0 || fam.GetSelectAll() ||
		fam.GetEntitlement() == nil || fam.GetEntitlement().GetUntil() != nil {
		t.Errorf("ben sees family as %v; want ana then him, none of ana's chats, paid with no end", fam)
	}
	if bensView[1].GetEntitlement() != nil || bensView[2].GetEntitlement() != nil {
		t.Errorf("ben sees unpaid as %v and lapsed as %v; want neither paid for", bensView[1], bensView[2])
	}
	anasView, err := view(ana)
	if err != nil {
		t.Fatal(err)
	}
	if len(anasView) != 2 || anasView[1].GetId() != work || !anasView[1].GetSelectAll() ||
		!anasView[1].GetEntitlement().GetUntil().AsTime().Equal(workEnds) ||
		len(anasView[0].GetChats()) != 1 || anasView[0].GetChats()[0] != shared {
		t.Errorf("ana sees %v; want family with her chat, then work with Select All on, paid for until %v", anasView,
			workEnds)
	}
	if evesView, err := view(eve); err != nil || len(evesView) != 0 {
		t.Errorf("eve sees %v, %v; want no Space", evesView, err)
	}
}
