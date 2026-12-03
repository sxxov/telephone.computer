package main

import (
	"fmt"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

func TestInviteLimitMatchesTheLargestPlanSold(t *testing.T) {
	t.Parallel()
	const schema = `
enum_type {
  name: "Plan"
  value { name: "PLAN_UNSPECIFIED" number: 0 options {
    [api.v1.seats]: 0 [api.v1.monthly_memorised_messages]: 0 [api.v1.sold_in_stores]: false
  } }
  value { name: "PLAN_LARGE" number: 1 options {
    [api.v1.seats]: 8 [api.v1.monthly_memorised_messages]: 40 [api.v1.sold_in_stores]: true
  } }
  value { name: "PLAN_MANUAL" number: 2 options {
    [api.v1.seats]: 20 [api.v1.monthly_memorised_messages]: 60 [api.v1.sold_in_stores]: false
  } }
  value { name: "PLAN_SMALL" number: 3 options {
    [api.v1.seats]: 3 [api.v1.monthly_memorised_messages]: 30 [api.v1.sold_in_stores]: true
  } }
}
message_type {
  name: "SpaceServiceInviteRequest"
  field { name: "emails" number: 1 label: LABEL_REPEATED type: TYPE_STRING
    options { [buf.validate.field] { repeated { max_items: %d } } }
  }
}`
	for _, tc := range []struct {
		name  string
		limit int
		want  string
	}{
		{name: "largest sold plan", limit: 8},
		{name: "smaller sold plan", limit: 3, want: "max_items is 3, want 8"},
		{name: "larger plan sold by contact", limit: 20, want: "max_items is 20, want 8"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			gen := buildPlugin(t, fixture.BuildProto(t, "api.v1", fmt.Sprintf(schema, tc.limit), nil))
			err := writeGoPlan(gen, listGenerated(gen))
			if tc.want == "" && err != nil || tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
				t.Errorf("writeGoPlan = %v, want %q", err, tc.want)
			}
		})
	}
}
