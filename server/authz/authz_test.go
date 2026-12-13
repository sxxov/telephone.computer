package authz_test

import (
	"context"
	"database/sql"
	"errors"
	"maps"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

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

// The tests' users, Spaces and chats.
const (
	ana, ben, eve        = "user-ana", "user-ben", "user-eve"
	family, work, unpaid = "space-family", "space-work", "space-unpaid"
	lapsed               = "space-lapsed"
)

var (
	shared = canon.FormatChatKey("testnet", "ana's account", "shared") // ana's, assigned to family at 20 and to work at 10
	kept   = canon.FormatChatKey("testnet", "ana's account", "kept")   // ana's, assigned nowhere
	bens   = canon.FormatChatKey("testnet", "ben's account", "bens")   // ben's, assigned to unpaid and lapsed alone
)

// workPaidFor is how long work is paid for from when fillSpaces fills the file.
const workPaidFor = 24 * time.Hour

// fillSpaces fills f: ana owns family, which ben joined, and work, paid for workPaidFor from now, where her Select All
// has been on since 30; ben owns unpaid, which is not paid for, and lapsed, whose paid period ended an hour ago. eve
// signed in and is in no Space. It returns when work's paid period ends, to the millisecond control.db keeps.
func fillSpaces(ctx context.Context, f *database.File) (workEnds time.Time, err error) {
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
					ID: m.space, Name: m.space, Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE,
					CreatedAt: int64(i),
				}); err != nil {
					return err
				}
			}
			if err := handler.AddMember(ctx, tx, m.space, m.user, m.role, int64(i)); err != nil {
				return err
			}
		}
		for _, a := range []struct {
			space, owner, chat string
			at                 int64
		}{{family, ana, shared, 20}, {work, ana, shared, 10}, {unpaid, ben, bens, 10}, {lapsed, ben, bens, 10}} {
			if err := assignChat(ctx, tx, a.space, a.owner, a.chat, a.at); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, "UPDATE space_members SET select_all_since = 30 WHERE space_id = ? AND "+
			"user_id = ?", work, ana); err != nil {
			return err
		}
		return q.GrantEntitlement(ctx, family)
	})
	if err != nil {
		return time.Time{}, err
	}
	workEnds = time.UnixMilli(start.Add(workPaidFor).UnixMilli())
	return workEnds, errors.Join(
		handler.PayUntil(ctx, f, lapsed, start.Add(-time.Hour)), handler.PayUntil(ctx, f, work, workEnds))
}

// assignChat assigns owner's chat to space at at, as no product code but authz's writes may: a fixture.
func assignChat(ctx context.Context, tx *sql.Tx, space, owner, chat string, at int64) error {
	_, err := tx.ExecContext(ctx, "INSERT INTO space_assignments (space_id, owner_id, chat_key, assigned_at) "+
		"VALUES (?, ?, ?, ?)", space, owner, chat, at)
	return err
}

// checkCase is an action an actor asks for, and the Grant it is admitted with, or the code and reason it is refused.
type checkCase struct {
	actor  string
	action authz.Action
	r      authz.Resource
	want   grant
	code   connect.Code
	why    error
}

// checkCases are each action admitted and refused, by its rule.
var checkCases = map[string]checkCase{
	"the owner reads her chat assigned one by one": {ana, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: shared},
		grant{Space: family, Role: apiv1.Role_ROLE_OWNER}, 0, nil},
	"a member reads another's assigned chat": {ben, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: shared},
		grant{Space: family, Role: apiv1.Role_ROLE_MEMBER}, 0, nil},
	"a member is refused another's unassigned chat": {ben, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: kept},
		grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
	"Select All shares every chat of its owner's": {ana, authz.ReadMemories, authz.Resource{Space: work, Owner: ana, Chat: kept},
		grant{Space: work, Role: apiv1.Role_ROLE_OWNER, SelectAll: true}, 0, nil},
	"one who is no member reads nothing": {eve, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: shared},
		grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
	"a chat is read through its owner's Space alone": {ben, authz.ReadMemories, authz.Resource{Space: family, Owner: ana, Chat: bens},
		grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
	"an assignment shares a chat through its own Space alone": {ana, authz.ReadMemories, authz.Resource{Space: family, Owner: ben, Chat: bens},
		grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
	"a Space not paid for shares nothing": {ben, authz.ReadMemories, authz.Resource{Space: unpaid, Owner: ben, Chat: bens},
		grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
	"a lapsed Space shares nothing": {ben, authz.ReadMemories, authz.Resource{Space: lapsed, Owner: ben, Chat: bens},
		grant{}, connect.CodePermissionDenied, authz.ErrNotShared},
	"a chat is processed for the paid Space it was assigned to first": {ana, authz.Process, authz.Resource{Chat: shared},
		grant{Space: work, Role: apiv1.Role_ROLE_OWNER, SelectAll: true}, 0, nil},
	"Select All funds a chat assigned nowhere else": {ana, authz.Process, authz.Resource{Chat: kept},
		grant{Space: work, Role: apiv1.Role_ROLE_OWNER, SelectAll: true}, 0, nil},
	"a chat in no paid Space is not processed": {ben, authz.Process, authz.Resource{Chat: bens},
		grant{}, connect.CodePermissionDenied, authz.ErrNotFunded},
	"a chat assigned nowhere is not processed": {eve, authz.Process, authz.Resource{Chat: kept},
		grant{}, connect.CodePermissionDenied, authz.ErrNotFunded},
	"a new id may be created": {eve, authz.Create, authz.Resource{Space: "space-new"},
		grant{Space: "space-new"}, 0, nil},
	"its owner may create a Space again": {ana, authz.Create, authz.Resource{Space: family},
		grant{Space: family, Role: apiv1.Role_ROLE_OWNER}, 0, nil},
	"a member may not create its Space again": {ben, authz.Create, authz.Resource{Space: family},
		grant{}, connect.CodeAlreadyExists, authz.ErrSpaceTaken},
	"another's Space id is taken": {eve, authz.Create, authz.Resource{Space: family},
		grant{}, connect.CodeAlreadyExists, authz.ErrSpaceTaken},
	"a member assigns": {ben, authz.Assign, authz.Resource{Space: family},
		grant{Space: family, Role: apiv1.Role_ROLE_MEMBER}, 0, nil},
	"one who is no member does not assign": {eve, authz.Assign, authz.Resource{Space: family},
		grant{}, connect.CodePermissionDenied, authz.ErrNotMember},
	"a Space that does not exist is one the actor is no member of": {eve, authz.Assign, authz.Resource{Space: "space-none"},
		grant{}, connect.CodePermissionDenied, authz.ErrNotMember},
	"a member sets Select All, and sees it": {ana, authz.SetSelectAll, authz.Resource{Space: work},
		grant{Space: work, Role: apiv1.Role_ROLE_OWNER, SelectAll: true}, 0, nil},
	"one who is no member does not set Select All": {eve, authz.SetSelectAll, authz.Resource{Space: work},
		grant{}, connect.CodePermissionDenied, authz.ErrNotMember},
	"the owner changes the plan": {ana, authz.ChangePlan, authz.Resource{Space: family},
		grant{Space: family, Role: apiv1.Role_ROLE_OWNER}, 0, nil},
	"a member does not change the plan": {ben, authz.ChangePlan, authz.Resource{Space: family},
		grant{}, connect.CodePermissionDenied, authz.ErrNotOwner},
	"one who is no member does not change the plan": {eve, authz.ChangePlan, authz.Resource{Space: family},
		grant{}, connect.CodePermissionDenied, authz.ErrNotMember},
}

// Each action is admitted exactly when its rule holds, with the Grant it acts through, and refused otherwise with the
// code and reason the rule names, quoting nothing of what it was asked.
func TestCheckAdmitsEachActionOnlyWhenItsRuleHolds(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	if _, err := fillSpaces(t.Context(), f); err != nil {
		t.Fatal(err)
	}
	for name, tc := range checkCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := handler.Check(t.Context(), f, tc.actor, tc.action, tc.r)
			if tc.why == nil {
				if err != nil || describeGrant(got) != tc.want {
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
func TestReadSpacesFundsWhatPaidSpacesAssignNow(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	workEnds, err := fillSpaces(t.Context(), f)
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
			v, err := handler.ReadSpaces(t.Context(), f, tc.user)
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
// processed for work, where it was assigned first, and ReadSpaces shows work paid for, funding Select All, ending then.
// From its end, her shared chat is processed for family, and ReadSpaces funds the chats she assigned there one by one.
func TestAPaidPeriodHoldsUntilItsEnd(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx, f := t.Context(), control.Open(t)
		workEnds, err := fillSpaces(ctx, f)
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
			g, err := handler.Check(ctx, f, ana, authz.Process, authz.Resource{Chat: kept})
			if (err == nil) != step.paid || err != nil && !errors.Is(err, authz.ErrNotFunded) ||
				step.paid && g.Space() != work {
				t.Errorf("%s, processing ana's kept chat: %+v, %v; want it funded by work: %v", step.name, g, err,
					step.paid)
			}
			read := authz.Resource{Space: work, Owner: ana, Chat: kept}
			_, err = handler.Check(ctx, f, ana, authz.ReadMemories, read)
			if (err == nil) != step.paid || err != nil && !errors.Is(err, authz.ErrNotShared) {
				t.Errorf("%s, reading ana's kept chat through work: %v; want it shared: %v", step.name, err, step.paid)
			}
			want, keys, until := family, []string{shared}, time.Time{}
			if step.paid {
				want, keys, until = work, nil, workEnds
			}
			if g, err := handler.Check(ctx, f, ana, authz.Process, authz.Resource{Chat: shared}); err != nil ||
				g.Space() != want {
				t.Errorf("%s, processing ana's shared chat: %+v, %v; want it funded by %s", step.name, g, err, want)
			}
			v, err := handler.ReadSpaces(ctx, f, ana)
			if err != nil || len(v.Spaces) != 2 || (v.Spaces[1].GetEntitlement() != nil) != step.paid ||
				v.Funded.GetSelectAll() != step.paid || !slices.Equal(v.Funded.GetKeys(), keys) || !v.Until.Equal(until) {
				t.Errorf("%s, ana sees %+v, %v; want work paid for, funding Select All, ending at %v: %v; else keys %q",
					step.name, v, err, workEnds, step.paid, keys)
			}
		}
	})
}

// grant is what a Grant grants, without the instant Check decided at, which a test on the real clock cannot know.
type grant struct {
	Space     string
	Role      apiv1.Role
	SelectAll bool
	Target    apiv1.Role
}

// describeGrant describes what g grants.
func describeGrant(g authz.Grant) grant {
	return grant{Space: g.Space(), Role: g.Role(), SelectAll: g.SelectAll(), Target: g.Target()}
}

// Check and ReadSpaces each read the clock themselves, and say the instant they read: an hour into the bubble, the
// present.
func TestADecisionSaysTheInstantItWasMadeAt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx, f := t.Context(), control.Open(t)
		if _, err := fillSpaces(ctx, f); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Hour)
		if g, err := handler.Check(ctx, f, ana, authz.Process, authz.Resource{Chat: kept}); err != nil ||
			!g.At().Equal(time.Now()) {
			t.Errorf("Check granted ana %+v, %v; want it granted at the present, %v", g, err, time.Now())
		}
		if v, err := handler.ReadSpaces(ctx, f, ana); err != nil || !v.At.Equal(time.Now()) {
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
	if _, err := fillSpaces(ctx, f); err != nil {
		t.Fatal(err)
	}
	// no product code writes an empty chat key: requests' chat keys are 64 hex digits
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		return assignChat(ctx, tx, family, ben, "", 5)
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := handler.Check(ctx, f, ben, authz.Process, authz.Resource{Chat: bens}); !errors.Is(err,
		authz.ErrNotFunded) {
		t.Errorf("processing ben's chat assigned to no paid Space: %v; want %v", err, authz.ErrNotFunded)
	}
	r := authz.Resource{Space: family, Owner: ben, Chat: bens}
	if _, err := handler.Check(ctx, f, ana, authz.ReadMemories, r); !errors.Is(err, authz.ErrNotShared) {
		t.Errorf("ana reading ben's chat through family: %v; want %v", err, authz.ErrNotShared)
	}
	if v, err := handler.ReadSpaces(ctx, f, ben); err != nil || v.Funded.GetSelectAll() ||
		slices.Contains(v.Funded.GetKeys(), bens) {
		t.Errorf("ben's Spaces fund %v, %v; want only the empty key, never Select All", v.Funded, err)
	}
}

// What a user sees of their Spaces: each, oldest first, with every member, their own role and Select All, how long it
// is paid for while it is, and only their own chats assigned one by one.
func TestReadSpacesShowsAUserTheirOwn(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	workEnds, err := fillSpaces(t.Context(), f)
	if err != nil {
		t.Fatal(err)
	}
	view := func(user string) ([]*apiv1.Space, error) {
		v, err := handler.ReadSpaces(t.Context(), f, user)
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

// BumpMembers moves every member's state version of a Space to now, or past what it was, and no one else's.
func TestBumpMembersMovesEveryMembersStateVersion(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	if _, err := fillSpaces(t.Context(), f); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	for range 2 {
		if err := f.Write(t.Context(), func(tx *sql.Tx) error {
			return authz.BumpMembers(t.Context(), tx, family, now)
		}); err != nil {
			t.Fatal(err)
		}
	}
	got := map[string]int64{}
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		for _, user := range []string{ana, ben, eve} {
			v, err := controldb.New(tx).ReadStateVersion(t.Context(), user)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			got[user] = v
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	want := map[string]int64{ana: now.UnixMicro() + 1, ben: now.UnixMicro() + 1, eve: 0}
	if !maps.Equal(got, want) {
		t.Errorf("two bumps leave the state versions %v; want ana's and ben's one past now, eve none: %v", got, want)
	}
}

// DepartSpaces moves the state of the members a departing user leaves once leave has run, so the doorbells it
// schedules ring their devices alone, never one of the user's own, which leave removed. An owner is refused before
// leave runs.
func TestDepartSpacesRingsOnlyTheMembersLeft(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	ctx := t.Context()
	if _, err := fillSpaces(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		for _, user := range []string{ana, ben, eve} {
			if _, err := tx.ExecContext(ctx, `INSERT INTO devices (id, user_id, session, platform, model, signed_in_at)
				VALUES (?, ?, ?, 'android', 'Pixel 9', 1)`, "device-"+user, user, "session-"+user); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO push_registrations (device_id, gateway, token)
				VALUES (?, 'fcm', ?)`, "device-"+user, "token-"+user); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO space_members (space_id, user_id, role, joined_at)
			VALUES (?, ?, ?, 40)`, family, eve, apiv1.Role_ROLE_MEMBER)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	leaveAs := func(user string) func(tx *sql.Tx) error {
		return func(tx *sql.Tx) error {
			return authz.DepartSpaces(ctx, tx, user, func() error {
				_, err := tx.ExecContext(ctx, "DELETE FROM users WHERE id = ?", user)
				return err
			})
		}
	}
	if err := f.Write(ctx, leaveAs(ana)); connect.CodeOf(err) != connect.CodeFailedPrecondition ||
		!errors.Is(err, authz.ErrOwnerStays) {
		t.Fatalf("DepartSpaces of family's owner = %v; want FailedPrecondition, %v", err, authz.ErrOwnerStays)
	}
	if err := f.Write(ctx, leaveAs(eve)); err != nil {
		t.Fatalf("DepartSpaces of family's member = %v", err)
	}
	rung := map[string]int{}
	if err := f.Read(ctx, func(tx *sql.Tx) error {
		for _, user := range []string{ana, ben, eve} {
			var n int
			if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM deferred WHERE kind = 'doorbell' AND key LIKE ?",
				"device-"+user+"%").Scan(&n); err != nil {
				return err
			}
			rung[user] = n
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if want := map[string]int{ana: 1, ben: 1, eve: 0}; !maps.Equal(rung, want) {
		t.Errorf("the departure scheduled doorbells %v; want ana's and ben's devices' alone: %v", rung, want)
	}
}

// RingMembers schedules one doorbell for each device of every member of a Space, however often it is called before the
// doorbell is sent, and no one else's; it moves no state version, since GetState shows them nothing new.
func TestRingMembersRingsEveryMemberWithoutMovingTheirState(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	ctx := t.Context()
	if _, err := fillSpaces(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		for _, user := range []string{ana, ben, eve} {
			if _, err := tx.ExecContext(ctx, `INSERT INTO devices (id, user_id, session, platform, model, signed_in_at)
				VALUES (?, ?, ?, 'android', 'Pixel 9', 1)`, "device-"+user, user, "session-"+user); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO push_registrations (device_id, gateway, token)
				VALUES (?, 'fcm', ?)`, "device-"+user, "token-"+user); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := f.Write(ctx, func(tx *sql.Tx) error {
			return authz.RingMembers(ctx, tx, family, time.Now())
		}); err != nil {
			t.Fatal(err)
		}
	}
	rung, versions := map[string]int{}, map[string]int64{}
	if err := f.Read(ctx, func(tx *sql.Tx) error {
		for _, user := range []string{ana, ben, eve} {
			var n int
			if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM deferred WHERE kind = 'doorbell' AND key LIKE ?",
				"device-"+user+"%").Scan(&n); err != nil {
				return err
			}
			rung[user] = n
			v, err := controldb.New(tx).ReadStateVersion(ctx, user)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			versions[user] = v
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if want := map[string]int{ana: 1, ben: 1, eve: 0}; !maps.Equal(rung, want) {
		t.Errorf("ringing family scheduled doorbells %v; want one for each member's device: %v", rung, want)
	}
	if want := map[string]int64{ana: 0, ben: 0, eve: 0}; !maps.Equal(versions, want) {
		t.Errorf("ringing family moved state versions to %v; want none moved", versions)
	}
}
