package apitest_test

import (
	"context"
	"testing"

	"telephone.computer/server/api/apitest"
	"telephone.computer/server/logging"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
)

// ServeState's client reaches the function through the generated handler with no session, and the call is logged to
// the logger it was given, as the server logs a call.
func TestServeStateServesGetStateToItsClient(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	ts, client := apitest.ServeState(logging.New(log), func(context.Context) (*apiv1.GetStateResponse, error) {
		return &apiv1.GetStateResponse{StateVersion: 7}, nil
	})
	got, err := client.GetState(t.Context(), &apiv1.GetStateRequest{})
	ts.Close()
	if err != nil || got.GetStateVersion() != 7 {
		t.Fatalf("GetState answered %v, %v; want state version 7", got, err)
	}
	logtest.Clean(t, log, `"msg":"call","procedure":"`+apiv1connect.StateServiceGetStateProcedure+`"`)
}
