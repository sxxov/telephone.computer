package apitest_test

import (
	"context"
	"errors"
	"testing"

	"telephone.computer/server/api/apitest"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/logging"
	"telephone.computer/server/store"
	"telephone.computer/server/store/storetest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqlitetest"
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

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

// A call Admitted runs with a live session runs as that session's device, and one with no session is refused as not
// signed in, as the session gate refuses it.
func TestAdmittedRunsACallAsItsSession(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	token, device, err := storetest.SignedIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	admitted, err := apitest.Admitted(ctx, f, apiv1connect.DeviceServiceListProcedure, token)
	if want := (session.Caller{User: "ana", Device: device}); err != nil || session.CallerOf(admitted) != want {
		t.Fatalf("a call with ana's session is admitted with %v; want it as %+v", err, want)
	}
	_, err = apitest.Admitted(ctx, f, apiv1connect.DeviceServiceListProcedure, "")
	if !errors.Is(err, session.ErrSignIn) {
		t.Errorf("a call with no session is admitted with %v; want %v", err, session.ErrSignIn)
	}
}
