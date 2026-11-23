package endpoint_test

import (
	"context"
	"errors"
	"io"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/harness/disk"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// ServeState's client reaches the function through the generated handler with no session, and the call is logged to
// the logger it was given, as the server logs a call.
func TestServeStateServesGetStateToItsClient(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	ts, client := endpoint.ServeState(logging.New(log), func(context.Context) (*apiv1.GetStateResponse, error) {
		return &apiv1.GetStateResponse{StateVersion: 7}, nil
	})
	got, err := client.GetState(t.Context(), &apiv1.GetStateRequest{})
	ts.Close()
	if err != nil || got.GetStateVersion() != 7 {
		t.Fatalf("GetState answered %v, %v; want state version 7", got, err)
	}
	sink.Clean(t, log, `"msg":"call","procedure":"`+apiv1connect.StateServiceGetStateProcedure+`"`)
}

// ServeInMemory's server runs in the test's synctest bubble until the test ends: its client reaches it, its handlers
// read the bubble's clock, which an hour's sleep moves at once, and the test's end closes it.
func TestServeInMemoryServesOnTheBubblesClockUntilTheTestEnds(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		held := &sink.T{TB: t}
		logger := logging.New(io.Discard)
		ts := endpoint.ServeInMemory(held, endpoint.StateMux(logger, func(context.Context) (*apiv1.GetStateResponse, error) {
			return &apiv1.GetStateResponse{StateVersion: uint64(time.Now().UnixMicro())}, nil
		}), logger)
		client := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL)
		time.Sleep(time.Hour)
		got, err := client.GetState(t.Context(), &apiv1.GetStateRequest{})
		if want := uint64(time.Now().UnixMicro()); err != nil || got.GetStateVersion() != want {
			t.Errorf("GetState answered %v, %v; want the bubble's clock, %d", got, err, want)
		}
		if reported := held.End(); len(reported) != 0 {
			t.Errorf("serving reported %q; want nothing", reported)
		}
		// a closed server gives no answer; the deadline only ends the call, as the in-memory network may take a dial and
		// never answer it
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		if got, err := client.GetState(ctx, &apiv1.GetStateRequest{}); got != nil || err == nil {
			t.Errorf("after the test's end, GetState answered %v, %v; want no answer: the server closed", got, err)
		}
	})
}

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// A call Admitted runs with a live session runs as that session's device, and one with no session is refused as not
// signed in, as the session gate refuses it.
func TestAdmittedRunsACallAsItsSession(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	token, device, err := disk.SignedIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	admitted, err := endpoint.Admitted(ctx, f, apiv1connect.DeviceServiceListProcedure, token)
	if want := (session.Caller{User: "ana", Device: device}); err != nil || session.CallerOf(admitted) != want {
		t.Fatalf("a call with ana's session is admitted with %v; want it as %+v", err, want)
	}
	_, err = endpoint.Admitted(ctx, f, apiv1connect.DeviceServiceListProcedure, "")
	if !errors.Is(err, session.ErrSignIn) {
		t.Errorf("a call with no session is admitted with %v; want %v", err, session.ErrSignIn)
	}
}
