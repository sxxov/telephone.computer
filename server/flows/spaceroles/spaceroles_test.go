package spaceroles_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/authz"
	"telephone.computer/server/harness/host"
	"telephone.computer/shared/canon"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

// Each SP-6 rule, call by call: who may make it, and the refusal of each who may not, which quotes neither the Space
// nor the person it names. SP-6's table (docs/product.md): owner and admin invite, accept or decline join requests,
// remove members, and see usage and seats; the owner alone changes roles, removes an admin, transfers ownership and
// deletes the Space; the last owner cannot be removed or leave. Changing the plan is billing's. One server serves
// every case, each over a team of its own.
func TestEachRoleMakesTheCallsSP6Allows(t *testing.T) {
	t.Parallel()
	url, stop, err := host.Boot(host.BuildEnvironment(t.TempDir(), t.TempDir(),
		map[string]string{"DEV_SIGN_IN_KEY": host.DevKey, "PAYMENT_BYPASS": "true"}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	var teams atomic.Int64
	callers := [4]string{"ana", "ben", "cy", "zed"}
	for name, call := range sp6Calls {
		for i, caller := range callers {
			t.Run(name+" by "+caller, func(t *testing.T) {
				t.Parallel()
				tm := newTeam(t, url, teams.Add(1))
				err := call(t.Context(), tm, caller)
				want := sp6Rules[name][i]
				if want == nil {
					if err != nil {
						t.Fatalf("%s by %s = %v; want it admitted", name, caller, err)
					}
					return
				}
				var refused *connect.Error
				if !errors.As(err, &refused) || refused.Code() != want.code || refused.Message() != want.why.Error() {
					t.Fatalf("%s by %s = %v; want %v, %v", name, caller, err, want.code, want.why)
				}
				for _, quoted := range []string{tm.space, tm.ids["cy"], tm.ids["col"], tm.ids["dan"], tm.invite} {
					if strings.Contains(err.Error(), quoted) {
						t.Errorf("the refusal quotes %q: %v", quoted, err)
					}
				}
			})
		}
	}
}

// team is a Space as SP-6 describes one, made through the calls a person makes: ana owns it, ben and col are its
// admins and cy a member, all through its invite link; dan's request to join waits; eve's address is invited; and zed
// is in no way part of it. Each person signs in on a device of their own.
type team struct {
	space  string
	spaces map[string]apiv1connect.SpaceServiceClient
	states map[string]apiv1connect.StateServiceClient
	ids    map[string]string // each person's user id, as GetState names them
	invite string            // the invite to eve's address
}

// newTeam makes the n-th team on the server at url, of people no other team has.
func newTeam(t *testing.T, url string, n int64) *team {
	ctx := t.Context()
	tm := &team{space: fmt.Sprintf("00000000-0000-4000-8000-%012d", n), spaces: map[string]apiv1connect.SpaceServiceClient{},
		states: map[string]apiv1connect.StateServiceClient{}, ids: map[string]string{}}
	for _, person := range []string{"ana", "ben", "col", "cy", "dan", "zed"} {
		req, err := host.SignInDev(fmt.Sprintf("%s-%d", person, n))
		if err != nil {
			t.Fatal(err)
		}
		signedIn, err := apiv1connect.NewAuthServiceClient(host.NewClient(""), url).SignIn(ctx, req)
		if err != nil {
			t.Fatal(err)
		}
		client := host.NewClient(signedIn.GetSessionToken())
		tm.states[person] = apiv1connect.NewStateServiceClient(client, url)
		state, err := tm.states[person].GetState(ctx, &apiv1.GetStateRequest{})
		if err != nil {
			t.Fatal(err)
		}
		tm.ids[person] = state.GetUserId()
		tm.spaces[person] = apiv1connect.NewSpaceServiceClient(client, url)
	}
	ana := tm.spaces["ana"]
	_, err := ana.Create(ctx, &apiv1.SpaceServiceCreateRequest{SpaceId: tm.space, Name: "Agents",
		Plan: apiv1.Plan_PLAN_TEAM, Chats: &apiv1.Chats{Keys: []string{canon.FormatChatKey("testnet", "linked", "a")}}})
	if err != nil {
		t.Fatal(err)
	}
	link, err := ana.CreateLink(ctx, &apiv1.CreateLinkRequest{SpaceId: tm.space})
	if err != nil {
		t.Fatal(err)
	}
	for _, person := range []string{"ben", "col", "cy", "dan"} {
		if _, err := tm.spaces[person].RequestToJoin(ctx,
			&apiv1.SpaceServiceRequestToJoinRequest{Token: link.GetToken()}); err != nil {
			t.Fatal(err)
		}
	}
	for _, person := range []string{"ben", "col", "cy"} {
		if _, err := ana.AcceptJoinRequest(ctx,
			&apiv1.AcceptJoinRequestRequest{SpaceId: tm.space, UserId: tm.ids[person]}); err != nil {
			t.Fatal(err)
		}
	}
	for _, person := range []string{"ben", "col"} {
		if _, err := ana.SetRole(ctx, &apiv1.SetRoleRequest{SpaceId: tm.space, UserId: tm.ids[person],
			Role: apiv1.Role_ROLE_ADMIN}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := ana.Invite(ctx, &apiv1.SpaceServiceInviteRequest{SpaceId: tm.space,
		Emails: []string{"Eve@Example.com"}}); err != nil {
		t.Fatal(err)
	}
	state, err := tm.states["ana"].GetState(ctx, &apiv1.GetStateRequest{})
	for _, s := range state.GetSpaces() {
		if s.GetId() == tm.space && len(s.GetInvites()) == 1 {
			tm.invite = s.GetInvites()[0].GetId()
		}
	}
	if err != nil || tm.invite == "" {
		t.Fatalf("ana's state = %v, %v; want her Space with eve's invite", state, err)
	}
	return tm
}

// refusal is a refused call's code and reason.
type refusal struct {
	code connect.Code
	why  error
}

// The refusals SP-6's rules answer.
var (
	notManager = refusal{connect.CodePermissionDenied, authz.ErrNotManager}
	notOwner   = refusal{connect.CodePermissionDenied, authz.ErrNotOwner}
	notMember  = refusal{connect.CodePermissionDenied, authz.ErrNotMember}
	ownerStays = refusal{connect.CodeFailedPrecondition, authz.ErrOwnerStays}
)

// sp6Calls is each call SP-6 rules on, made by caller on the team's Space.
var sp6Calls = map[string]func(ctx context.Context, tm *team, caller string) error{
	"Invite": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].Invite(ctx, &apiv1.SpaceServiceInviteRequest{
			SpaceId: tm.space, Emails: []string{"new@example.com"},
		})
		return err
	},
	"RevokeInvite": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].RevokeInvite(ctx, &apiv1.RevokeInviteRequest{SpaceId: tm.space, InviteId: tm.invite})
		return err
	},
	"CreateLink": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].CreateLink(ctx, &apiv1.CreateLinkRequest{SpaceId: tm.space})
		return err
	},
	"RevokeLink": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].RevokeLink(ctx, &apiv1.RevokeLinkRequest{SpaceId: tm.space})
		return err
	},
	"AcceptJoinRequest": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].AcceptJoinRequest(ctx, &apiv1.AcceptJoinRequestRequest{
			SpaceId: tm.space, UserId: tm.ids["dan"],
		})
		return err
	},
	"DeclineJoinRequest": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].DeclineJoinRequest(ctx, &apiv1.DeclineJoinRequestRequest{
			SpaceId: tm.space, UserId: tm.ids["dan"],
		})
		return err
	},
	"RemoveMember of a member": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].RemoveMember(ctx, &apiv1.RemoveMemberRequest{SpaceId: tm.space, UserId: tm.ids["cy"]})
		return err
	},
	"RemoveMember of an admin": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].RemoveMember(ctx, &apiv1.RemoveMemberRequest{SpaceId: tm.space, UserId: tm.ids["col"]})
		return err
	},
	"RemoveMember of the owner": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].RemoveMember(ctx, &apiv1.RemoveMemberRequest{SpaceId: tm.space, UserId: tm.ids["ana"]})
		return err
	},
	"Usage": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].Usage(ctx, &apiv1.UsageRequest{SpaceId: tm.space})
		return err
	},
	"SetRole": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].SetRole(ctx, &apiv1.SetRoleRequest{
			SpaceId: tm.space, UserId: tm.ids["cy"], Role: apiv1.Role_ROLE_ADMIN,
		})
		return err
	},
	"SetRole of the owner": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].SetRole(ctx, &apiv1.SetRoleRequest{
			SpaceId: tm.space, UserId: tm.ids["ana"], Role: apiv1.Role_ROLE_MEMBER,
		})
		return err
	},
	"TransferOwnership": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].TransferOwnership(ctx, &apiv1.TransferOwnershipRequest{
			SpaceId: tm.space, UserId: tm.ids["cy"],
		})
		return err
	},
	"Delete": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].Delete(ctx, &apiv1.SpaceServiceDeleteRequest{SpaceId: tm.space})
		return err
	},
	"Leave": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].Leave(ctx, &apiv1.LeaveRequest{SpaceId: tm.space})
		return err
	},
	"Update": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].Update(ctx, &apiv1.SpaceServiceUpdateRequest{
			SpaceId: tm.space, Name: "Renamed", Color: apiv1.SpaceColor_SPACE_COLOR_TEAL,
		})
		return err
	},
	"PauseHistory": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].PauseHistory(ctx, &apiv1.PauseHistoryRequest{SpaceId: tm.space})
		return err
	},
	"ContinueHistory": func(ctx context.Context, tm *team, caller string) error {
		_, err := tm.spaces[caller].ContinueHistory(ctx, &apiv1.ContinueHistoryRequest{SpaceId: tm.space})
		return err
	},
}

// sp6Rules is what each of sp6Calls answers the owner, an admin, a member and one who is no member; nil
// admits.
var sp6Rules = map[string][4]*refusal{
	"Invite":                    {nil, nil, &notManager, &notMember},
	"RevokeInvite":              {nil, nil, &notManager, &notMember},
	"CreateLink":                {nil, nil, &notManager, &notMember},
	"RevokeLink":                {nil, nil, &notManager, &notMember},
	"AcceptJoinRequest":         {nil, nil, &notManager, &notMember},
	"DeclineJoinRequest":        {nil, nil, &notManager, &notMember},
	"RemoveMember of a member":  {nil, nil, &notManager, &notMember},
	"RemoveMember of an admin":  {nil, &notOwner, &notManager, &notMember},
	"RemoveMember of the owner": {&ownerStays, &ownerStays, &notManager, &notMember},
	"Usage":                     {nil, nil, &notManager, &notMember},
	"SetRole":                   {nil, &notOwner, &notOwner, &notMember},
	"SetRole of the owner":      {&ownerStays, &notOwner, &notOwner, &notMember},
	"TransferOwnership":         {nil, &notOwner, &notOwner, &notMember},
	"Delete":                    {nil, &notOwner, &notOwner, &notMember},
	"Leave":                     {&ownerStays, nil, nil, nil},
	"Update":                    {nil, nil, &notManager, &notMember},
	"PauseHistory":              {nil, nil, &notManager, &notMember},
	"ContinueHistory":           {nil, nil, &notManager, &notMember},
}
