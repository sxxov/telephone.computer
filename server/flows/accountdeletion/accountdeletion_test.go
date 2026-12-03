package accountdeletion_test

import (
	"errors"
	"io"
	"slices"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/authz"
	"telephone.computer/server/harness/host"
	"telephone.computer/shared/canon"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
)

// Deleting an account signs every one of its devices out and takes it out of each Space it is in, and the members
// left learn it at once: their state moves, and their Space no longer lists it. Their own sessions stay.
func TestDeletingAnAccountTakesItOutOfItsSpaces(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	url, stop := boot(t, buildEnvironment(t), sink.New(t))
	t.Cleanup(func() { checkStop(t, stop) })
	ana := []*person{signIn(t, url, "ana"), signIn(t, url, "ana")}
	ben := signIn(t, url, "ben")
	space := makeSpace(t, ben, ana[0])
	seen := readState(t, ben)
	if member := findSpace(seen.GetSpaces(), space).GetMembers(); !hasMember(member, ana[0].id) {
		t.Fatalf("before the deletion ben's Space lists %v; want ana in it", member)
	}
	confirm, err := host.ConfirmDeletion(ana[0].subject)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ana[0].auth.DeleteAccount(ctx, confirm); err != nil {
		t.Fatalf("DeleteAccount = %v", err)
	}
	for i, device := range ana {
		if _, err := device.devices.List(ctx, &apiv1.DeviceServiceListRequest{}); connect.CodeOf(err) !=
			connect.CodeUnauthenticated {
			t.Errorf("the deleted account's device %d lists its devices: %v; want Unauthenticated", i, err)
		}
	}
	now := readState(t, ben)
	if now.GetStateVersion() <= seen.GetStateVersion() {
		t.Errorf("ben's state version = %d; want past %d, so he learns ana left", now.GetStateVersion(),
			seen.GetStateVersion())
	}
	if member := findSpace(now.GetSpaces(), space).GetMembers(); hasMember(member, ana[0].id) {
		t.Errorf("after the deletion ben's Space lists %v; want ana gone from it", member)
	}
}

// A Space's owner cannot delete their account until they transfer the Space or delete it (C126): the refusal says
// why without quoting the token, and the account, its session and its Space stay as they were. Nor is the account
// logged for deletion, which the next boot would erase: on it, the owner's session still reads their Space.
func TestASpaceOwnerCannotDeleteTheirAccount(t *testing.T) {
	t.Parallel()
	ctx, log, env := t.Context(), sink.New(t), buildEnvironment(t)
	url, stop := boot(t, env, log)
	ana := signIn(t, url, "ana")
	ben := signIn(t, url, "ben")
	space := makeSpace(t, ana, ben)
	before := readState(t, ana)
	confirm, err := host.ConfirmDeletion(ana.subject)
	if err != nil {
		t.Fatal(err)
	}
	_, err = ana.auth.DeleteAccount(ctx, confirm)
	var refused *connect.Error
	if !errors.As(err, &refused) || refused.Code() != connect.CodeFailedPrecondition ||
		refused.Message() != authz.ErrOwnerStays.Error() {
		t.Fatalf("DeleteAccount by the Space's owner = %v; want FailedPrecondition, %v", err, authz.ErrOwnerStays)
	}
	if form, holds := sink.FindSentinel(err.Error()); holds {
		t.Errorf("the refusal quotes the token (%s): %v", form, err)
	}
	after := readState(t, ana)
	if after.GetStateVersion() != before.GetStateVersion() || findSpace(after.GetSpaces(), space).GetRole() != apiv1.Role_ROLE_OWNER {
		t.Errorf("after the refusal ana's state = %v; want it unchanged from %v, her Space hers", after, before)
	}
	checkStop(t, stop)
	url, stop = boot(t, env, log)
	t.Cleanup(func() { checkStop(t, stop) })
	connectClients(ana, url)
	if next := readState(t, ana); findSpace(next.GetSpaces(), space).GetRole() != apiv1.Role_ROLE_OWNER {
		t.Errorf("on the next boot ana's state = %v; want her Space hers, as no erasure was logged", next)
	}
}

// person is one device signed in as the dev account subject, with the clients it calls through and the user id its
// state names.
type person struct {
	subject string
	session string
	id      string
	auth    apiv1connect.AuthServiceClient
	devices apiv1connect.DeviceServiceClient
	state   apiv1connect.StateServiceClient
	spaces  apiv1connect.SpaceServiceClient
}

// buildEnvironment returns the environment of a server that takes dev sign-ins and needs no payment for a Space, over
// a data directory and a replica of the test's own, which a second boot over it reuses.
func buildEnvironment(t *testing.T) map[string]string {
	return host.BuildEnvironment(t.TempDir(), t.TempDir(),
		map[string]string{"DEV_SIGN_IN_KEY": host.DevKey, "PAYMENT_BYPASS": "true"})
}

// boot boots env's server, logging to log, a sink, so a subject or key that reaches the log fails the test, and
// returns its URL and stop.
func boot(t *testing.T, env map[string]string, log io.Writer) (url string, stop func() error) {
	url, stop, err := host.Boot(env, log)
	if err != nil {
		t.Fatal(err)
	}
	return url, stop
}

// checkStop stops a server and fails t unless it drained cleanly.
func checkStop(t *testing.T, stop func() error) {
	if err := stop(); err != nil {
		t.Errorf("the server stopped with %v, want a clean drain", err)
	}
}

// signIn signs a new device in on the server at url as name's dev account, whose subject holds the sentinel, so a
// token quoted anywhere fails the test.
func signIn(t *testing.T, url, name string) *person {
	ctx := t.Context()
	p := &person{subject: name + sink.Sentinel}
	req, err := host.SignInDev(p.subject)
	if err != nil {
		t.Fatal(err)
	}
	p.auth = apiv1connect.NewAuthServiceClient(host.NewClient(""), url)
	signedIn, err := p.auth.SignIn(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	p.session = signedIn.GetSessionToken()
	connectClients(p, url)
	p.id = readState(t, p).GetUserId()
	return p
}

// connectClients points p's clients at the server at url, calling with p's session, as the app does after a restart.
func connectClients(p *person, url string) {
	client := host.NewClient(p.session)
	p.auth = apiv1connect.NewAuthServiceClient(client, url)
	p.devices = apiv1connect.NewDeviceServiceClient(client, url)
	p.state = apiv1connect.NewStateServiceClient(client, url)
	p.spaces = apiv1connect.NewSpaceServiceClient(client, url)
}

// makeSpace has owner create a Space and member join it through its invite link, and returns the Space's id.
func makeSpace(t *testing.T, owner, member *person) string {
	ctx := t.Context()
	const space = "00000000-0000-4000-8000-000000000001"
	if _, err := owner.spaces.Create(ctx, &apiv1.SpaceServiceCreateRequest{SpaceId: space, Name: "Agents",
		Plan: apiv1.Plan_PLAN_TEAM, Chats: &apiv1.Chats{Keys: []string{canon.FormatChatKey("testnet", "login", "a")}}}); err != nil {
		t.Fatal(err)
	}
	link, err := owner.spaces.CreateLink(ctx, &apiv1.CreateLinkRequest{SpaceId: space})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := member.spaces.RequestToJoin(ctx,
		&apiv1.SpaceServiceRequestToJoinRequest{Token: link.GetToken()}); err != nil {
		t.Fatal(err)
	}
	if _, err := owner.spaces.AcceptJoinRequest(ctx,
		&apiv1.AcceptJoinRequestRequest{SpaceId: space, UserId: member.id}); err != nil {
		t.Fatal(err)
	}
	return space
}

// readState reads p's state as their app does.
func readState(t *testing.T, p *person) *apiv1.GetStateResponse {
	state, err := p.state.GetState(t.Context(), &apiv1.GetStateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	return state
}

// findSpace finds the Space space among spaces, or nil.
func findSpace(spaces []*apiv1.Space, space string) *apiv1.Space {
	for _, s := range spaces {
		if s.GetId() == space {
			return s
		}
	}
	return nil
}

// hasMember reports whether members lists the user id: a Space names its members by id alone, never by subject.
func hasMember(members []*apiv1.SpaceMember, id string) bool {
	return slices.ContainsFunc(members, func(m *apiv1.SpaceMember) bool { return m.GetUserId() == id })
}
