package spaces_test

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strconv"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/identity"
	"telephone.computer/server/spaces"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// team is a Space as SP-6 describes one, made through the calls a person makes: ana owns it, ben and col are its
// admins and cy a member, all through its invite link; dan's request to join waits; eve, signed in with eve's address,
// is invited by email and is no member yet; and zed is in no way part of it.
type team struct {
	s       *spaces.Service
	f       *database.File
	landing *bucket.Landing
	as      map[string]context.Context
	link    string
	invite  string // eve's invite's id
}

// eveAddress is the address eve signed in with, which ana invites as she wrote it.
const eveAddress = "Eve@Example.com"

// newTeam makes the team on a fresh control.db, on plan.
func newTeam(t *testing.T, plan apiv1.Plan) *team {
	ctx := t.Context()
	tm := &team{f: control.Open(t), landing: &bucket.Landing{}, as: map[string]context.Context{}}
	tm.s = spaces.New(tm.f, tm.landing.Wait, true)
	for _, user := range []string{"ana", "ben", "col", "cy", "dan", "eve", "zed"} {
		c, err := signIn(ctx, tm.f, user, apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		tm.as[user] = c
	}
	if err := recordSignInEmail(ctx, tm.f, "eve", "eve@example.com"); err != nil {
		t.Fatal(err)
	}
	req := create(chatA)
	req.Plan = plan
	if _, err := tm.s.Create(tm.as["ana"], req); err != nil {
		t.Fatal(err)
	}
	link, err := tm.s.CreateLink(tm.as["ana"], apiv1server.CreateLinkRequest{SpaceId: space})
	if err != nil {
		t.Fatal(err)
	}
	tm.link = link.GetToken()
	joining := []string{"ben", "col", "cy"}
	if plan == apiv1.Plan_PLAN_PERSONAL {
		joining = nil // Begin with the owner as the only member.
	}
	for _, user := range append(joining, "dan") {
		if _, err := tm.s.RequestToJoin(tm.as[user], apiv1server.SpaceServiceRequestToJoinRequest{
			Token: sensitive.NewSecret(tm.link),
		}); err != nil {
			t.Fatal(err)
		}
	}
	for _, user := range joining {
		if _, err := tm.s.AcceptJoinRequest(tm.as["ana"], apiv1server.AcceptJoinRequestRequest{
			SpaceId: space, UserId: user,
		}); err != nil {
			t.Fatal(err)
		}
	}
	for _, user := range []string{"ben", "col"}[:min(2, len(joining))] {
		if _, err := tm.s.SetRole(tm.as["ana"], apiv1server.SetRoleRequest{
			SpaceId: space, UserId: user, Role: apiv1.Role_ROLE_ADMIN,
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := tm.s.Invite(tm.as["ana"], apiv1server.SpaceServiceInviteRequest{
		SpaceId: space, Emails: []string{eveAddress},
	}); err != nil {
		t.Fatal(err)
	}
	v, err := handler.ListSpaces(ctx, tm.f, "eve")
	if err != nil || len(v.Invitations) != 1 {
		t.Fatalf("eve's invitations = %v, %v; want ana's", v.Invitations, err)
	}
	tm.invite = v.Invitations[0].GetId()
	return tm
}

// recordSignInEmail has user's last sign-in vouch for address, as SignIn records a provider's verified email.
func recordSignInEmail(ctx context.Context, f *database.File, user, address string) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		_, err := controldb.New(tx).SetUserEmail(ctx, controldb.SetUserEmailParams{
			ID: user, EmailDigest: identity.HashEmail(address),
		})
		return err
	})
}

// listRoles lists each member of the team's Space by their role, as ana sees them.
func (tm *team) listRoles(t *testing.T) map[string]apiv1.Role {
	v, err := handler.ListSpaces(t.Context(), tm.f, "ana")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]apiv1.Role{}
	for _, s := range v.Spaces {
		for _, m := range s.GetMembers() {
			got[m.GetUserId()] = m.GetRole()
		}
	}
	return got
}

// The last owner cannot leave or be removed, but can hand the Space on: once ana transfers it to cy, cy owns it and
// cannot leave, and ana, its admin now, can.
func TestTheLastOwnerCannotLeaveUntilTheyTransfer(t *testing.T) {
	t.Parallel()
	tm := newTeam(t, apiv1.Plan_PLAN_TEAM)
	leave := func(user string) error {
		_, err := tm.s.Leave(tm.as[user], apiv1server.LeaveRequest{SpaceId: space})
		return err
	}
	if err := leave("ana"); connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, authz.ErrOwnerStays) {
		t.Fatalf("the owner's Leave = %v; want FailedPrecondition, %v", err, authz.ErrOwnerStays)
	}
	if _, err := tm.s.TransferOwnership(tm.as["ana"], apiv1server.TransferOwnershipRequest{
		SpaceId: space, UserId: "cy",
	}); err != nil {
		t.Fatal(err)
	}
	if got := tm.listRoles(t); got["cy"] != apiv1.Role_ROLE_OWNER || got["ana"] != apiv1.Role_ROLE_ADMIN {
		t.Fatalf("after the transfer the roles are %v; want cy the owner and ana an admin", got)
	}
	if err := leave("cy"); !errors.Is(err, authz.ErrOwnerStays) {
		t.Errorf("the new owner's Leave = %v; want %v", err, authz.ErrOwnerStays)
	}
	if err := leave("ana"); err != nil {
		t.Fatalf("the old owner's Leave = %v; want her out", err)
	}
	if _, ok := tm.listRoles(t)["ana"]; ok {
		// ana sees no Space once she has left, so she sees no roles at all
		t.Errorf("ana is still a member")
	}
	if err := leave("ana"); err != nil || tm.landing.CountCalls() < 2 {
		t.Errorf("leaving again = %v after %d waits; want it to change nothing and wait again", err,
			tm.landing.CountCalls())
	}
}

// Delete answers once the bucket holds it. A retry after the wait failed finds the Space gone and waits again before
// it answers, so no answer says the Space is deleted while a restore could bring it back.
func TestARetriedDeleteWaitsForTheBucketAgain(t *testing.T) {
	t.Parallel()
	tm := newTeam(t, apiv1.Plan_PLAN_TEAM)
	behind := connect.NewError(connect.CodeUnavailable, errors.New("the bucket is behind"))
	tm.landing.Answer(behind)
	before := tm.landing.CountCalls()
	for i := range 2 {
		_, err := tm.s.Delete(tm.as["ana"], apiv1server.SpaceServiceDeleteRequest{SpaceId: space})
		if connect.CodeOf(err) != connect.CodeUnavailable || tm.landing.CountCalls() != before+i+1 {
			t.Fatalf("Delete %d with the bucket behind = %v after %d waits; want Unavailable after %d", i+1, err,
				tm.landing.CountCalls()-before, i+1)
		}
	}
	tm.landing.Answer(nil)
	_, err := tm.s.Delete(tm.as["ana"], apiv1server.SpaceServiceDeleteRequest{SpaceId: space})
	if connect.CodeOf(err) != connect.CodePermissionDenied || !errors.Is(err, authz.ErrNotMember) ||
		tm.landing.CountCalls() != before+3 {
		t.Errorf("Delete once the bucket holds it = %v after %d waits; want PermissionDenied, %v, after 3", err,
			tm.landing.CountCalls()-before, authz.ErrNotMember)
	}
}

// A member who leaves or is removed takes their chats out with them: from its commit on, no one reads them through the
// Space, and the call answers only once the bucket holds that.
func TestRemovingAMemberTakesTheirChatsOut(t *testing.T) {
	t.Parallel()
	for name, remove := range map[string]func(tm *team) error{
		"Leave": func(tm *team) error {
			_, err := tm.s.Leave(tm.as["cy"], apiv1server.LeaveRequest{SpaceId: space})
			return err
		},
		"RemoveMember": func(tm *team) error {
			_, err := tm.s.RemoveMember(tm.as["ben"], apiv1server.RemoveMemberRequest{SpaceId: space, UserId: "cy"})
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx := t.Context()
			tm := newTeam(t, apiv1.Plan_PLAN_TEAM)
			if _, err := tm.s.Assign(tm.as["cy"], apiv1server.SpaceServiceAssignRequest{
				SpaceId: space, Chats: makeChats(chatB),
			}); err != nil {
				t.Fatal(err)
			}
			r := authz.Resource{Space: space, Owner: "cy", Chat: chatB}
			if _, err := handler.Check(ctx, tm.f, "ana", authz.ReadMemories, r); err != nil {
				t.Fatalf("before, ana reads cy's chat: %v", err)
			}
			waits := tm.landing.CountCalls()
			tm.landing.RunDuring(func() {
				if _, err := handler.Check(ctx, tm.f, "ana", authz.ReadMemories, r); !errors.Is(err, authz.ErrNotShared) {
					t.Errorf("while %s waits for the bucket, ana reads cy's chat: %v; want refused", name, err)
				}
			})
			if err := remove(tm); err != nil || tm.landing.CountCalls() != waits+1 {
				t.Fatalf("%s = %v after %d waits; want an answer after one", name, err, tm.landing.CountCalls()-waits)
			}
		})
	}
}

// Join takes an invite to the address the caller signed in with, whatever its case, while the Space has a seat; the
// invite then goes. A Space whose seats are full refuses every newcomer, by invite or by request, and admits none.
func TestJoiningNeedsTheInvitedAddressAndASeat(t *testing.T) {
	t.Parallel()
	t.Run("an invite to the caller's address", func(t *testing.T) {
		t.Parallel()
		ctx := t.Context()
		tm := newTeam(t, apiv1.Plan_PLAN_TEAM)
		join := func(user string) error {
			_, err := tm.s.Join(tm.as[user], apiv1server.SpaceServiceJoinRequest{InviteId: tm.invite})
			return err
		}
		if err := join("zed"); connect.CodeOf(err) != connect.CodeNotFound || !errors.Is(err, spaces.ErrNoInvite) {
			t.Errorf("zed taking eve's invite = %v; want NotFound, %v", err, spaces.ErrNoInvite)
		}
		if err := join("eve"); err != nil {
			t.Fatalf("eve's Join = %v", err)
		}
		if got := tm.listRoles(t)["eve"]; got != apiv1.Role_ROLE_MEMBER {
			t.Errorf("after her Join, eve is %v; want a member", got)
		}
		if v, err := handler.ListSpaces(ctx, tm.f, "eve"); err != nil || len(v.Invitations) != 0 {
			t.Errorf("after her Join, eve's invitations are %v, %v; want none", v.Invitations, err)
		}
	})
	t.Run("a full Space", func(t *testing.T) {
		t.Parallel()
		plan := apiv1.Plan_PLAN_PERSONAL
		tm := newTeam(t, plan)
		seats := plan.Seats()
		for occupied := 1; occupied < seats; occupied++ {
			user := "member" + strconv.Itoa(occupied)
			member, err := signIn(t.Context(), tm.f, user, apiv1.Provider_PROVIDER_DEV)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := tm.s.RequestToJoin(member, apiv1server.SpaceServiceRequestToJoinRequest{
				Token: sensitive.NewSecret(tm.link),
			}); err != nil {
				t.Fatal(err)
			}
			if _, err := tm.s.AcceptJoinRequest(tm.as["ana"], apiv1server.AcceptJoinRequestRequest{
				SpaceId: space, UserId: user,
			}); err != nil {
				t.Fatal(err)
			}
		}
		_, err := tm.s.Join(tm.as["eve"], apiv1server.SpaceServiceJoinRequest{InviteId: tm.invite})
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, authz.ErrNoSeat) {
			t.Errorf("eve's Join of a full Space = %v; want FailedPrecondition, %v", err, authz.ErrNoSeat)
		}
		_, err = tm.s.AcceptJoinRequest(tm.as["ana"], apiv1server.AcceptJoinRequestRequest{SpaceId: space, UserId: "dan"})
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, authz.ErrNoSeat) {
			t.Errorf("accepting dan into a full Space = %v; want FailedPrecondition, %v", err, authz.ErrNoSeat)
		}
		if got := tm.listRoles(t); len(got) != seats {
			t.Errorf("the full Space's members are %v; want %d members", got, seats)
		}
		usage, err := tm.s.Usage(tm.as["ana"], apiv1server.UsageRequest{SpaceId: space})
		if err != nil || usage.GetSeats() != uint32(seats) || usage.GetMembers() != uint32(seats) || usage.GetPlan() != plan {
			t.Errorf("its Usage = %v, %v; want %v, %d seats and members", usage, err, plan, seats)
		}
	})
}

// Owners and admins see a Space's invites, link and pending requests in GetState, and members do not; the invitee sees
// their invite. A revoked link takes no more requests, while the requests it brought stay.
func TestManagersSeeInvitesAndRequests(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	tm := newTeam(t, apiv1.Plan_PLAN_TEAM)
	for user, managed := range map[string]bool{"ana": true, "ben": true, "cy": false} {
		v, err := handler.ListSpaces(ctx, tm.f, user)
		if err != nil || len(v.Spaces) != 1 {
			t.Fatalf("%s sees %v, %v", user, v.Spaces, err)
		}
		s := v.Spaces[0]
		sees := len(s.GetInvites()) == 1 && s.GetInvites()[0].GetEmail() == eveAddress && s.GetLinkExpiresAt() != nil &&
			len(s.GetJoinRequests()) == 1 && s.GetJoinRequests()[0].GetUserId() == "dan"
		hidden := len(s.GetInvites()) == 0 && s.GetLinkExpiresAt() == nil && len(s.GetJoinRequests()) == 0
		if managed && !sees || !managed && !hidden {
			t.Errorf("%s sees invites %v, link %v, requests %v; want eve's invite, the link and dan's request: %v",
				user, s.GetInvites(), s.GetLinkExpiresAt(), s.GetJoinRequests(), managed)
		}
	}
	if _, err := tm.s.RevokeLink(tm.as["ben"], apiv1server.RevokeLinkRequest{SpaceId: space}); err != nil {
		t.Fatal(err)
	}
	_, err := tm.s.RequestToJoin(tm.as["zed"], apiv1server.SpaceServiceRequestToJoinRequest{
		Token: sensitive.NewSecret(tm.link),
	})
	if connect.CodeOf(err) != connect.CodeNotFound || !errors.Is(err, spaces.ErrNoLink) {
		t.Errorf("a request through the revoked link = %v; want NotFound, %v", err, spaces.ErrNoLink)
	}
	v, err := handler.ListSpaces(ctx, tm.f, "ana")
	if err != nil || len(v.Spaces[0].GetJoinRequests()) != 1 {
		t.Errorf("after the link's revoke, ana sees requests %v, %v; want dan's still", v.Spaces[0].GetJoinRequests(), err)
	}
}

// A change to a Space's membership moves the state version of every member, the one who leaves among them, and of no
// one else.
func TestAMembershipChangeMovesEveryMembersStateVersion(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	tm := newTeam(t, apiv1.Plan_PLAN_TEAM)
	versions := func() map[string]int64 {
		got := map[string]int64{}
		for _, user := range []string{"ana", "ben", "col", "cy", "zed"} {
			_, v, err := readView(ctx, tm.f, user)
			if err != nil {
				t.Fatal(err)
			}
			got[user] = v
		}
		return got
	}
	before := versions()
	if _, err := tm.s.Leave(tm.as["cy"], apiv1server.LeaveRequest{SpaceId: space}); err != nil {
		t.Fatal(err)
	}
	after := versions()
	var moved []string
	for user, v := range after {
		if v != before[user] {
			moved = append(moved, user)
		}
	}
	slices.Sort(moved)
	if want := []string{"ana", "ben", "col", "cy"}; !slices.Equal(moved, want) {
		t.Errorf("cy's Leave moved the versions of %v; want %v", moved, want)
	}
}
