package authz_test

import (
	"testing"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/proto"

	"telephone.computer/server/authz"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Invite takes at most a Company plan's seats of addresses, a number the schema's rule can spell only as a literal; it
// is the one Seats answers, until each plan's facts are options on the schema's Plan.
func TestInviteTakesAtMostACompanyPlansSeats(t *testing.T) {
	t.Parallel()
	fd := (&apiv1.SpaceServiceInviteRequest{}).ProtoReflect().Descriptor().Fields().ByName("emails")
	rules, ok := proto.GetExtension(fd.Options(), validate.E_Field).(*validate.FieldRules)
	if !ok {
		t.Fatal("SpaceServiceInviteRequest.emails has no protovalidate rules")
	}
	if got, want := rules.GetRepeated().GetMaxItems(), uint64(authz.Seats(apiv1.Plan_PLAN_COMPANY)); got != want {
		t.Errorf("Invite takes at most %d addresses; want a Company plan's %d seats", got, want)
	}
}
