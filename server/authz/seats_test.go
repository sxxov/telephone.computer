package authz_test

import (
	"testing"

	"telephone.computer/server/authz"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Invite takes at most a Company plan's seats of addresses, a number the schema's rule can spell only as a literal; it
// is the one Seats answers, until each plan's facts are options on the schema's Plan.
func TestInviteTakesAtMostACompanyPlansSeats(t *testing.T) {
	t.Parallel()
	if got, want := apiv1.SpaceServiceInviteRequest_EmailsMaxItems, authz.Seats(apiv1.Plan_PLAN_COMPANY); got != want {
		t.Errorf("Invite takes at most %d addresses; want a Company plan's %d seats", got, want)
	}
}
