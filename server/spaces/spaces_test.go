package spaces_test

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"slices"
	"sync"
	"testing"
	"testing/synctest"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/spaces"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// The tests' Space ids and chat keys.
const space, other = "00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"

var (
	chatA = canon.FormatChatKey("testnet", "linked", "a")
	chatB = canon.FormatChatKey("testnet", "linked", "b")
	chatC = canon.FormatChatKey("testnet", "linked", "c") // never assigned
)

// signIn adds user to f, signed in through provider, and returns ctx as a call runs as them once the gate has
// admitted it.
func signIn(ctx context.Context, f *database.File, user string, provider apiv1.Provider) (context.Context, error) {
	token, _, err := handler.SignIn(ctx, f, user, provider)
	if err != nil {
		return nil, err
	}
	return endpoint.Admit(ctx, f, apiv1connect.SpaceServiceCreateProcedure, token)
}

// canRead reports whether user may read, through the test Space, the memories they keep of chat: authz's answer.
func canRead(ctx context.Context, f *database.File, user, chat string) (bool, error) {
	r := authz.Resource{Space: space, Owner: user, Chat: chat}
	_, err := handler.Check(ctx, f, user, authz.ReadMemories, r)
	if connect.CodeOf(err) == connect.CodePermissionDenied && errors.Is(err, authz.ErrNotShared) {
		return false, nil
	}
	return err == nil, err
}

// readView reads what GetState shows user of their Spaces, and their state version.
func readView(ctx context.Context, f *database.File, user string) (found []*apiv1.Space, version int64, err error) {
	v, err := handler.ReadSpaces(ctx, f, user)
	if err != nil {
		return nil, 0, err
	}
	found = v.Spaces
	err = f.Read(ctx, func(tx *sql.Tx) error {
		version, err = controldb.New(tx).ReadStateVersion(ctx, user)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	})
	return found, version, err
}

// makeCreateRequest makes the request that creates the test Space, named Family, with chats.
func makeCreateRequest(chats ...string) apiv1server.SpaceServiceCreateRequest {
	return apiv1server.SpaceServiceCreateRequest{
		SpaceId: space, Name: "Family", Plan: apiv1.Plan_PLAN_TEAM, Chats: makeChats(chats...),
	}
}

func makeChats(chats ...string) apiv1server.Chats { return apiv1server.Chats{Keys: chats} }

// An assigned chat is shared through the Space and an unassigned one is not; Unassign takes a chat's memories away at
// its commit and answers only once the bucket holds that, and a bucket that has not caught up answers the wait's
// refusal while the change stands.
func TestAnUnassignedChatIsRefusedAndAnAssignedOneAdmitted(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	l := &bucket.Landing{}
	s := spaces.New(f, l.Wait, true, logging.New(sink.New(t)))
	ana, err := signIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(ana, makeCreateRequest(chatA, chatB)); err != nil {
		t.Fatal(err)
	}
	for chat, want := range map[string]bool{chatA: true, chatB: true, chatC: false} {
		if got, err := canRead(ctx, f, "ana", chat); err != nil || got != want {
			t.Errorf("before Unassign, chat %.4s reads %v, %v; want %v", chat, got, err, want)
		}
	}
	l.RunDuring(func() {
		if got, err := canRead(ctx, f, "ana", chatA); err != nil || got {
			t.Errorf("while Unassign waits for the bucket, the chat reads %v, %v; want refused from the commit on", got,
				err)
		}
	})
	_, err = s.Unassign(ana, apiv1server.SpaceServiceUnassignRequest{SpaceId: space, Chats: makeChats(chatA)})
	if err != nil || l.CountCalls() != 1 {
		t.Fatalf("Unassign = %v after %d waits; want an answer after one", err, l.CountCalls())
	}
	if got, err := canRead(ctx, f, "ana", chatB); err != nil || !got {
		t.Errorf("after Unassign, the chat left assigned reads %v, %v; want admitted", got, err)
	}

	l.RunDuring(nil)
	l.Answer(connect.NewError(connect.CodeUnavailable, errors.New("not landed")))
	unassignB := apiv1server.SpaceServiceUnassignRequest{SpaceId: space, Chats: makeChats(chatB)}
	if _, err := s.Unassign(ana, unassignB); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("Unassign while the bucket lags = %v; want the wait's Unavailable", err)
	}
	if got, err := canRead(ctx, f, "ana", chatB); err != nil || got {
		t.Errorf("after an Unavailable Unassign, the chat reads %v, %v; want the change to stand", got, err)
	}
	if _, err := s.Unassign(ana, unassignB); connect.CodeOf(err) != connect.CodeUnavailable || l.CountCalls() != 3 {
		t.Errorf("the retry = %v after %d waits; want it to wait again, as the first did", err, l.CountCalls())
	}
}

// Unassigning a chat rings the doorbell of each device its owner registered, in the write that unassigns it, so they
// learn of it without asking (RFC §7.8); it rings no device unregistered, nor anyone else's.
func TestUnassigningAChatRingsEachRegisteredDevice(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	s := spaces.New(f, (&bucket.Landing{}).Wait, true, logging.New(sink.New(t)))
	ana, err := signIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(ana, makeCreateRequest(chatA)); err != nil {
		t.Fatal(err)
	}
	phone, err := handler.RegisterDevice(ctx, f, "ana", apiv1.PushGateway_PUSH_GATEWAY_FCM, "fcm-phone")
	if err != nil {
		t.Fatal(err)
	}
	tablet, err := handler.RegisterDevice(ctx, f, "ana", apiv1.PushGateway_PUSH_GATEWAY_FCM, "fcm-tablet")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := handler.RegisterDevice(ctx, f, "ben", apiv1.PushGateway_PUSH_GATEWAY_FCM, "fcm-ben"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Unassign(ana, apiv1server.SpaceServiceUnassignRequest{SpaceId: space, Chats: makeChats(chatA)}); err != nil {
		t.Fatal(err)
	}
	var rung []string
	if err := f.Read(ctx, func(tx *sql.Tx) error {
		due, err := controldb.New(tx).ListDueDeferred(ctx, controldb.ListDueDeferredParams{DueAt: math.MaxInt64, Limit: 10})
		for _, row := range due {
			if row.Kind == serverv1.DeferredKind_DEFERRED_KIND_DOORBELL {
				rung = append(rung, row.Key)
			}
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	slices.Sort(rung)
	want := []string{phone + "/", tablet + "/"}
	slices.Sort(want)
	if !slices.Equal(rung, want) {
		t.Errorf("Unassign rang %v; want the server's doorbell of ana's registered devices alone: %v", rung, want)
	}
}

// While Select All is on, Unassign changes nothing and says to turn it off; turning it off waits for the bucket, and
// leaves the chats assigned one by one.
func TestSelectAllCoversEveryChatUntilItIsOff(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	l := &bucket.Landing{}
	s := spaces.New(f, l.Wait, true, logging.New(sink.New(t)))
	ana, err := signIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	req := makeCreateRequest(chatA)
	req.SelectAll = true
	if _, err := s.Create(ana, req); err != nil {
		t.Fatal(err)
	}
	if got, err := canRead(ctx, f, "ana", chatC); err != nil || !got {
		t.Errorf("under Select All, a chat assigned nowhere reads %v, %v; want admitted", got, err)
	}
	_, err = s.Unassign(ana, apiv1server.SpaceServiceUnassignRequest{SpaceId: space, Chats: makeChats(chatA)})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, spaces.ErrSelectAll) || l.CountCalls() != 0 {
		t.Errorf("Unassign under Select All = %v after %d waits; want FailedPrecondition, %v, and no wait", err,
			l.CountCalls(), spaces.ErrSelectAll)
	}
	if got, err := canRead(ctx, f, "ana", chatA); err != nil || !got {
		t.Errorf("after the refused Unassign, the chat reads %v, %v; want it unchanged", got, err)
	}
	for range 2 { // the retry of one whose wait failed waits again
		if _, err := s.SetSelectAll(ana, apiv1server.SetSelectAllRequest{SpaceId: space}); err != nil {
			t.Fatal(err)
		}
	}
	if l.CountCalls() != 2 {
		t.Errorf("turning Select All off twice waited %d times; want each to wait", l.CountCalls())
	}
	for chat, want := range map[string]bool{chatA: true, chatC: false} {
		if got, err := canRead(ctx, f, "ana", chat); err != nil || got != want {
			t.Errorf("with Select All off, chat %.4s reads %v, %v; want %v", chat, got, err, want)
		}
	}
	if _, err := s.SetSelectAll(ana, apiv1server.SetSelectAllRequest{SpaceId: space, On: true}); err != nil || l.CountCalls() != 2 {
		t.Errorf("turning Select All on = %v after %d waits; want no wait, since it removes no access", err, l.CountCalls())
	}
}

// Create makes one Space under the caller's id, which a retry leaves as it is and another person cannot take; with the
// payment bypass on, the Space is paid for at once, whoever vouched for its owner, and with it off, it is not.
func TestCreateMakesTheCallersSpaceOnce(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		provider     apiv1.Provider
		bypass, paid bool
	}{
		"with the payment bypass, a dev sign-in's is paid for at once": {apiv1.Provider_PROVIDER_DEV, true, true},
		"with the payment bypass, any sign-in's is":                    {apiv1.Provider_PROVIDER_APPLE, true, true},
		"without it, even a dev sign-in's is not":                      {apiv1.Provider_PROVIDER_DEV, false, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx := t.Context()
			f := control.Open(t)
			s := spaces.New(f, (&bucket.Landing{}).Wait, tc.bypass, logging.New(sink.New(t)))
			ana, err := signIn(ctx, f, "ana", tc.provider)
			if err != nil {
				t.Fatal(err)
			}
			ben, err := signIn(ctx, f, "ben", tc.provider)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.Create(ana, makeCreateRequest(chatA)); err != nil {
				t.Fatal(err)
			}
			made, version, err := readView(ctx, f, "ana")
			if err != nil || len(made) != 1 || made[0].GetRole() != apiv1.Role_ROLE_OWNER ||
				made[0].GetName() != "Family" || len(made[0].GetChats()) != 1 || version == 0 {
				t.Fatalf("after Create, ana sees %v at version %d, %v; want her one Space with its chat", made, version, err)
			}
			if paid := made[0].GetEntitlement() != nil && made[0].GetEntitlement().GetUntil() == nil; paid != tc.paid {
				t.Errorf("the new Space's entitlement is %v; want paid with no end: %v", made[0].GetEntitlement(), tc.paid)
			}
			retry := makeCreateRequest(chatB)
			retry.Name = "Another name"
			if _, err := s.Create(ana, retry); err != nil {
				t.Fatalf("a retry = %v; want the Space as it stands", err)
			}
			again, versionAgain, err := readView(ctx, f, "ana")
			if err != nil || len(again) != 1 || again[0].GetName() != "Family" || len(again[0].GetChats()) != 1 ||
				versionAgain != version {
				t.Errorf("after a retry, ana sees %v at version %d; want it unchanged at %d", again, versionAgain, version)
			}
			if _, err := s.Create(ben, makeCreateRequest(chatC)); connect.CodeOf(err) != connect.CodeAlreadyExists ||
				!errors.Is(err, authz.ErrSpaceTaken) {
				t.Errorf("another person's Create of the id = %v; want AlreadyExists", err)
			}
			if bens, _, err := readView(ctx, f, "ben"); err != nil || len(bens) != 0 {
				t.Errorf("after his refused Create, ben sees %v, %v; want no Space", bens, err)
			}
		})
	}
}

// One who is no member of a Space changes nothing in it, and waits for nothing.
func TestOnlyAMemberChangesASpace(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	l := &bucket.Landing{}
	s := spaces.New(f, l.Wait, true, logging.New(sink.New(t)))
	ana, err := signIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	eve, err := signIn(ctx, f, "eve", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(ana, makeCreateRequest(chatA)); err != nil {
		t.Fatal(err)
	}
	_, anasVersion, err := readView(ctx, f, "ana")
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		caller string
		call   func() error
		spaces int // what the caller sees of their Spaces, before and after
	}{
		"Assign": {"eve", func() error {
			_, err := s.Assign(eve, apiv1server.SpaceServiceAssignRequest{SpaceId: space, Chats: makeChats(chatA)})
			return err
		}, 0},
		"Unassign": {"eve", func() error {
			_, err := s.Unassign(eve, apiv1server.SpaceServiceUnassignRequest{SpaceId: space, Chats: makeChats(chatA)})
			return err
		}, 0},
		"SetSelectAll": {"eve", func() error {
			_, err := s.SetSelectAll(eve, apiv1server.SetSelectAllRequest{SpaceId: space})
			return err
		}, 0},
		"Assign to a Space that does not exist": {"ana", func() error {
			_, err := s.Assign(ana, apiv1server.SpaceServiceAssignRequest{SpaceId: other, Chats: makeChats(chatA)})
			return err
		}, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if err := tc.call(); connect.CodeOf(err) != connect.CodePermissionDenied || !errors.Is(err, authz.ErrNotMember) {
				t.Errorf("%s = %v; want PermissionDenied, %v", name, err, authz.ErrNotMember)
			}
			want := int64(0)
			if tc.caller == "ana" {
				want = anasVersion
			}
			if seen, version, err := readView(ctx, f, tc.caller); err != nil || len(seen) != tc.spaces || version != want ||
				l.CountCalls() != 0 {
				t.Errorf("%s then sees %v at version %d, %v, after %d waits; want %d Spaces at %d, and no wait",
					tc.caller, seen, version, err, l.CountCalls(), tc.spaces, want)
			}
		})
	}
}

// A user's state version moves only when a call changes what GetState shows them, and always past the one before,
// even while the clock stands still.
func TestTheStateVersionMovesOnlyWithAChange(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		f := control.Open(t)
		s := spaces.New(f, (&bucket.Landing{}).Wait, true, logging.New(sink.New(t)))
		ana, err := signIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.Create(ana, makeCreateRequest(chatA)); err != nil {
			t.Fatal(err)
		}
		_, last, err := readView(ctx, f, "ana")
		if err != nil {
			t.Fatal(err)
		}
		assign := func(chat string) error {
			_, err := s.Assign(ana, apiv1server.SpaceServiceAssignRequest{SpaceId: space, Chats: makeChats(chat)})
			return err
		}
		unassign := func(chat string) error {
			_, err := s.Unassign(ana, apiv1server.SpaceServiceUnassignRequest{SpaceId: space, Chats: makeChats(chat)})
			return err
		}
		selectAll := func(on bool) error {
			_, err := s.SetSelectAll(ana, apiv1server.SetSelectAllRequest{SpaceId: space, On: on})
			return err
		}
		for _, step := range []struct {
			name  string
			call  func() error
			moves bool
		}{
			{"assigning a chat assigned already", func() error { return assign(chatA) }, false},
			{"assigning a new chat", func() error { return assign(chatB) }, true},
			{"unassigning a chat assigned nowhere", func() error { return unassign(chatC) }, false},
			{"unassigning an assigned chat", func() error { return unassign(chatB) }, true},
			{"turning Select All on", func() error { return selectAll(true) }, true},
			{"turning it on again", func() error { return selectAll(true) }, false},
			{"turning it off", func() error { return selectAll(false) }, true},
			{"turning it off again", func() error { return selectAll(false) }, false},
		} {
			if err := step.call(); err != nil {
				t.Fatalf("%s: %v", step.name, err)
			}
			_, version, err := readView(ctx, f, "ana")
			if err != nil {
				t.Fatal(err)
			}
			if moved := version != last; moved != step.moves || version < last {
				t.Errorf("%s moved the version from %d to %d; want it moved: %v, never back", step.name, last, version,
					step.moves)
			}
			last = version
		}
	})
}

// Two people racing to create a Space under one id, each retrying, end with one Space: whoever came first owns it, and
// every call of the other is refused.
func TestRacingCreatesMakeOneSpace(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		f := control.Open(t)
		s := spaces.New(f, (&bucket.Landing{}).Wait, true, logging.New(sink.New(t)))
		callers := map[string]context.Context{}
		for _, user := range []string{"ana", "ben"} {
			c, err := signIn(ctx, f, user, apiv1.Provider_PROVIDER_DEV)
			if err != nil {
				t.Fatal(err)
			}
			callers[user] = c
		}
		var (
			wg      sync.WaitGroup
			mu      sync.Mutex
			refused = map[string]int{}
		)
		for range 4 {
			for user, c := range callers {
				wg.Go(func() {
					_, err := s.Create(c, makeCreateRequest(chatA))
					mu.Lock()
					defer mu.Unlock()
					if connect.CodeOf(err) == connect.CodeAlreadyExists {
						refused[user]++
					} else if err != nil {
						t.Errorf("%s's Create: %v", user, err)
					}
				})
			}
		}
		wg.Wait()
		owner, loser := "ana", "ben"
		if refused["ana"] > 0 {
			owner, loser = "ben", "ana"
		}
		if refused[owner] != 0 || refused[loser] != 4 {
			t.Fatalf("refused %v; want every call of one person and none of the other", refused)
		}
		made, _, err := readView(ctx, f, owner)
		if err != nil || len(made) != 1 || len(made[0].GetMembers()) != 1 || len(made[0].GetChats()) != 1 {
			t.Errorf("%s sees %v, %v; want one Space with them its one member", owner, made, err)
		}
	})
}

// Delete answers once the bucket holds it. A retry after the wait failed finds the Space gone and waits again before
// it answers, so no answer says the Space is deleted while a restore could bring it back.
func TestARetriedDeleteWaitsForTheBucketAgain(t *testing.T) {
	t.Parallel()
	tm := newTeam(t, apiv1.Plan_PLAN_TEAM)
	behind := connect.NewError(connect.CodeUnavailable, errors.New("the bucket is behind"))
	tm.landing.Answer(behind)
	before := tm.landing.CountCalls()
	for i := range 2 {
		_, err := tm.s.Delete(tm.as["ana"], apiv1server.SpaceServiceDeleteRequest{SpaceId: space})
		if connect.CodeOf(err) != connect.CodeUnavailable || tm.landing.CountCalls() != before+i+1 {
			t.Fatalf("Delete %d with the bucket behind = %v after %d waits; want Unavailable after %d", i+1, err,
				tm.landing.CountCalls()-before, i+1)
		}
	}
	tm.landing.Answer(nil)
	_, err := tm.s.Delete(tm.as["ana"], apiv1server.SpaceServiceDeleteRequest{SpaceId: space})
	if connect.CodeOf(err) != connect.CodePermissionDenied || !errors.Is(err, authz.ErrNotMember) ||
		tm.landing.CountCalls() != before+3 {
		t.Errorf("Delete once the bucket holds it = %v after %d waits; want PermissionDenied, %v, after 3", err,
			tm.landing.CountCalls()-before, authz.ErrNotMember)
	}
}
