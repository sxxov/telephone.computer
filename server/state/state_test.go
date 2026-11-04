package state_test

import (
	"context"
	"io"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica/replicatest"
	"telephone.computer/server/spaces"
	"telephone.computer/server/state"
	"telephone.computer/server/store"
	"telephone.computer/server/store/storetest"
	"telephone.computer/shared/chatkey"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/sqltx"
)

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

const space = "00000000-0000-4000-8000-00000000000a"

// serve starts StateService and SpaceService over f, behind the gate, as the server mounts them, and returns their
// clients, GetState's over GET, and how to stop them.
func serve(f *sqltx.File) (apiv1connect.StateServiceClient, apiv1connect.SpaceServiceClient, func()) {
	mux := api.NewMux(logging.New(io.Discard), session.Gate(f))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(state.New(f)))
	api.Mount(mux, apiv1server.NewSpaceServiceHandler, apiv1server.SpaceServer(
		spaces.New(f, (&replicatest.Landing{}).Landed)))
	ts := httptest.NewUnstartedServer(nil)
	ts.Config = api.NewServer(mux, logging.New(io.Discard))
	ts.Start()
	return apiv1connect.NewStateServiceClient(ts.Client(), ts.URL, connect.WithHTTPGet()),
		apiv1connect.NewSpaceServiceClient(ts.Client(), ts.URL), ts.Close
}

// as is ctx for a call made with session, and the call's headers.
func as(ctx context.Context, session string) (context.Context, connect.CallInfo) {
	ctx, call := connect.NewClientContext(ctx)
	call.RequestHeader().Set("Authorization", "Bearer "+session)
	return ctx, call
}

// getState is a device's GetState with session, sending etag as If-None-Match unless empty: the state, or nil when
// unchanged, and the ETag it answered.
func getState(ctx context.Context, client apiv1connect.StateServiceClient, session, etag string) (
	*apiv1.GetStateResponse, string, error,
) {
	ctx, call := as(ctx, session)
	if etag != "" {
		call.RequestHeader().Set("If-None-Match", etag)
	}
	res, err := client.GetState(ctx, &apiv1.GetStateRequest{})
	if connect.IsNotModifiedError(err) {
		return nil, call.ResponseHeader().Get("Etag"), nil
	}
	return res, call.ResponseHeader().Get("Etag"), err
}

// A device that holds the current ETag gets 304 Not Modified, and one whose state changed since gets the new state
// under a new ETag, the version quoted. Another user's change leaves the caller's ETag as it was.
func TestGetStateAnswersNotModifiedUntilTheStateChanges(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	states, spacesClient, stop := serve(f)
	t.Cleanup(stop)
	sessions := map[string]string{}
	for _, user := range []string{"ana", "ben"} {
		token, err := storetest.SignedIn(ctx, f, user, apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		sessions[user] = token
	}
	ana := sessions["ana"]
	first, etag, err := getState(ctx, states, ana, "")
	if err != nil || first == nil || first.GetUserId() != "ana" || len(first.GetSpaces()) != 0 ||
		etag != state.ETag(first.GetStateVersion()) {
		t.Fatalf("a first GetState = %v, ETag %q, %v; want ana's empty state under its version", first, etag, err)
	}
	if again, same, err := getState(ctx, states, ana, etag); err != nil || again != nil || same != etag {
		t.Errorf("GetState with the current ETag = %v, ETag %q, %v; want Not Modified", again, same, err)
	}

	bens, _ := as(ctx, sessions["ben"])
	if _, err := spacesClient.Create(bens, &apiv1.SpaceServiceCreateRequest{
		SpaceId: "00000000-0000-4000-8000-00000000000b", Name: "Ben's", Plan: apiv1.Plan_PLAN_PERSONAL, SelectAll: true,
	}); err != nil {
		t.Fatal(err)
	}
	if again, same, err := getState(ctx, states, ana, etag); err != nil || again != nil || same != etag {
		t.Errorf("after another user's change, ana's GetState = %v, ETag %q, %v; want Not Modified", again, same, err)
	}

	anas, _ := as(ctx, ana)
	if _, err := spacesClient.Create(anas, &apiv1.SpaceServiceCreateRequest{
		SpaceId: space, Name: "Family", Plan: apiv1.Plan_PLAN_TEAM,
		Chats: &apiv1.Chats{Keys: []string{chatkey.Of("testnet", "login", "a")}},
	}); err != nil {
		t.Fatal(err)
	}
	changed, newer, err := getState(ctx, states, ana, etag)
	if err != nil || changed == nil || newer == etag || newer != state.ETag(changed.GetStateVersion()) ||
		changed.GetStateVersion() <= first.GetStateVersion() || len(changed.GetSpaces()) != 1 ||
		changed.GetSpaces()[0].GetId() != space || len(changed.GetSpaces()[0].GetChats()) != 1 {
		t.Fatalf("after ana's Create, GetState with the old ETag = %v, ETag %q, %v; want her Space under a later "+
			"version", changed, newer, err)
	}
	if again, same, err := getState(ctx, states, ana, `"0", W/`+newer); err != nil || again != nil || same != newer {
		t.Errorf("GetState with a list holding the current ETag, weak = %v, ETag %q, %v; want Not Modified", again,
			same, err)
	}
}

// A POST, which no cache keeps, always answers the state, whatever ETag it carries.
func TestGetStateOverPostAnswersTheState(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	mux := api.NewMux(logging.New(io.Discard), session.Gate(f))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(state.New(f)))
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	token, err := storetest.SignedIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	post := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL)
	res, etag, err := getState(ctx, post, token, state.ETag(0))
	if err != nil || res == nil || etag != state.ETag(0) {
		t.Errorf("GetState over POST with the current ETag = %v, ETag %q, %v; want the state", res, etag, err)
	}
}

// If-None-Match names the ETag when any tag of its list does, weak or strong, or when it is "*".
func TestMatches(t *testing.T) {
	t.Parallel()
	for header, want := range map[string]bool{
		`"7"`:              true,
		`W/"7"`:            true,
		`"6", "7"`:         true,
		` "6" ,W/"7" `:     true,
		`*`:                true,
		`"6"`:              false,
		`"77"`:             false,
		`7`:                false,
		``:                 false,
		`"6", W/"8", "70"`: false,
	} {
		t.Run(header, func(t *testing.T) {
			t.Parallel()
			if got := state.Matches(header, state.ETag(7)); got != want {
				t.Errorf("Matches(%q, %s) = %v, want %v", header, state.ETag(7), got, want)
			}
		})
	}
}
