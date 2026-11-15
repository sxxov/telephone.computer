package spaces_test

import (
	"errors"
	"strings"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Each SP-6 rule, call by call: who may make it, and the refusal of each who may not, which quotes neither the Space
// nor the person it names. SP-6's table (docs/product.md): owner and admin invite, accept or decline join requests,
// remove members, and see usage and seats; the owner alone changes roles, removes an admin, transfers ownership and
// deletes the Space; the last owner cannot be removed or leave. Changing the plan is billing's.
func TestEachRoleMakesTheCallsSP6Allows(t *testing.T) {
	t.Parallel()
	callers := [4]string{"ana", "ben", "cy", "zed"}
	for name, call := range sp6Calls {
		for i, caller := range callers {
			t.Run(name+" by "+caller, func(t *testing.T) {
				t.Parallel()
				tm := newTeam(t, apiv1.Plan_PLAN_TEAM)
				err := call(tm, caller)
				want := sp6Rules[name][i]
				if want == nil {
					if err != nil {
						t.Fatalf("%s by %s = %v; want it admitted", name, caller, err)
					}
					return
				}
				if connect.CodeOf(err) != want.code || !errors.Is(err, want.why) {
					t.Fatalf("%s by %s = %v; want %v, %v", name, caller, err, want.code, want.why)
				}
				for _, quoted := range []string{space, "cy", "col", "dan", tm.invite} {
					if strings.Contains(err.Error(), quoted) {
						t.Errorf("the refusal quotes %q: %v", quoted, err)
					}
				}
			})
		}
	}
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
var sp6Calls = map[string]func(tm *team, caller string) error{
	"Invite": func(tm *team, caller string) error {
		_, err := tm.s.Invite(tm.as[caller], apiv1server.SpaceServiceInviteRequest{
			SpaceId: space, Emails: []string{"new@example.com"},
		})
		return err
	},
	"RevokeInvite": func(tm *team, caller string) error {
		_, err := tm.s.RevokeInvite(tm.as[caller], apiv1server.RevokeInviteRequest{SpaceId: space, InviteId: tm.invite})
		return err
	},
	"CreateLink": func(tm *team, caller string) error {
		_, err := tm.s.CreateLink(tm.as[caller], apiv1server.CreateLinkRequest{SpaceId: space})
		return err
	},
	"RevokeLink": func(tm *team, caller string) error {
		_, err := tm.s.RevokeLink(tm.as[caller], apiv1server.RevokeLinkRequest{SpaceId: space})
		return err
	},
	"AcceptJoinRequest": func(tm *team, caller string) error {
		_, err := tm.s.AcceptJoinRequest(tm.as[caller], apiv1server.AcceptJoinRequestRequest{
			SpaceId: space, UserId: "dan",
		})
		return err
	},
	"DeclineJoinRequest": func(tm *team, caller string) error {
		_, err := tm.s.DeclineJoinRequest(tm.as[caller], apiv1server.DeclineJoinRequestRequest{
			SpaceId: space, UserId: "dan",
		})
		return err
	},
	"RemoveMember of a member": func(tm *team, caller string) error {
		_, err := tm.s.RemoveMember(tm.as[caller], apiv1server.RemoveMemberRequest{SpaceId: space, UserId: "cy"})
		return err
	},
	"RemoveMember of an admin": func(tm *team, caller string) error {
		_, err := tm.s.RemoveMember(tm.as[caller], apiv1server.RemoveMemberRequest{SpaceId: space, UserId: "col"})
		return err
	},
	"RemoveMember of the owner": func(tm *team, caller string) error {
		_, err := tm.s.RemoveMember(tm.as[caller], apiv1server.RemoveMemberRequest{SpaceId: space, UserId: "ana"})
		return err
	},
	"Usage": func(tm *team, caller string) error {
		_, err := tm.s.Usage(tm.as[caller], apiv1server.UsageRequest{SpaceId: space})
		return err
	},
	"SetRole": func(tm *team, caller string) error {
		_, err := tm.s.SetRole(tm.as[caller], apiv1server.SetRoleRequest{
			SpaceId: space, UserId: "cy", Role: apiv1.Role_ROLE_ADMIN,
		})
		return err
	},
	"SetRole of the owner": func(tm *team, caller string) error {
		_, err := tm.s.SetRole(tm.as[caller], apiv1server.SetRoleRequest{
			SpaceId: space, UserId: "ana", Role: apiv1.Role_ROLE_MEMBER,
		})
		return err
	},
	"TransferOwnership": func(tm *team, caller string) error {
		_, err := tm.s.TransferOwnership(tm.as[caller], apiv1server.TransferOwnershipRequest{
			SpaceId: space, UserId: "cy",
		})
		return err
	},
	"Delete": func(tm *team, caller string) error {
		_, err := tm.s.Delete(tm.as[caller], apiv1server.SpaceServiceDeleteRequest{SpaceId: space})
		return err
	},
	"Leave": func(tm *team, caller string) error {
		_, err := tm.s.Leave(tm.as[caller], apiv1server.LeaveRequest{SpaceId: space})
		return err
	},
	"Update": func(tm *team, caller string) error {
		_, err := tm.s.Update(tm.as[caller], apiv1server.SpaceServiceUpdateRequest{
			SpaceId: space, Name: "Renamed", Color: apiv1.SpaceColor_SPACE_COLOR_TEAL,
		})
		return err
	},
	"PauseHistory": func(tm *team, caller string) error {
		_, err := tm.s.PauseHistory(tm.as[caller], apiv1server.PauseHistoryRequest{SpaceId: space})
		return err
	},
	"ContinueHistory": func(tm *team, caller string) error {
		_, err := tm.s.ContinueHistory(tm.as[caller], apiv1server.ContinueHistoryRequest{SpaceId: space})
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
