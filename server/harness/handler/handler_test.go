package handler_test

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/authz"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/templates"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

const family = "space-family"

var chat = canon.FormatChatKey("testnet", "ana's account", "a")

// seedShared fills f: ana owns family, which is paid for, and assigned chat to it; eve signed in and is in no Space.
func seedShared(ctx context.Context, f *database.File) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		for _, user := range []string{"ana", "eve"} {
			err := q.AddUser(ctx, controldb.AddUserParams{ID: user, Provider: apiv1.Provider_PROVIDER_DEV, Subject: user})
			if err != nil {
				return err
			}
		}
		err := q.AddSpace(ctx, controldb.AddSpaceParams{
			ID: family, Name: "Family", Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE,
		})
		if err != nil {
			return err
		}
		if err := handler.AddMember(ctx, tx, family, "ana", apiv1.Role_ROLE_OWNER, 0); err != nil {
			return err
		}
		if err := handler.AssignChat(ctx, tx, family, "ana", chat, 0); err != nil {
			return err
		}
		return q.GrantEntitlement(ctx, family)
	})
}

// Check answers as authz.Check does: the owner of a paid Space reads the memories of her chat assigned to it, as its
// owner, and one who is no member is refused, the chat not shared with them.
func TestCheckAnswersAsAuthzDoes(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	if err := seedShared(ctx, f); err != nil {
		t.Fatal(err)
	}
	r := authz.Resource{Space: family, Owner: "ana", Chat: chat}
	g, err := handler.Check(ctx, f, "ana", authz.ReadMemories, r)
	if err != nil || g.Space() != family || g.Role() != apiv1.Role_ROLE_OWNER || g.SelectAll() {
		t.Errorf("ana's read = %+v, %v; want it granted through %s, as its owner", g, err, family)
	}
	_, err = handler.Check(ctx, f, "eve", authz.ReadMemories, r)
	if connect.CodeOf(err) != connect.CodePermissionDenied || !errors.Is(err, authz.ErrNotShared) {
		t.Errorf("eve's read = %v; want PermissionDenied, %v", err, authz.ErrNotShared)
	}
}

func TestReadSpacesShowsAsAuthzDoes(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	if err := seedShared(ctx, f); err != nil {
		t.Fatal(err)
	}
	v, err := handler.ReadSpaces(ctx, f, "ana")
	if err != nil || len(v.Spaces) != 1 || v.Spaces[0].GetId() != family || v.Spaces[0].GetEntitlement() == nil ||
		!slices.Equal(v.Spaces[0].GetChats(), []string{chat}) || !slices.Equal(v.Funded.GetKeys(), []string{chat}) ||
		!v.Until.IsZero() {
		t.Errorf("ana sees %+v, %v; want family, paid for with no end, her chat assigned and funded", v, err)
	}
	if v, err := handler.ReadSpaces(ctx, f, "eve"); err != nil || len(v.Spaces) != 0 ||
		v.Funded.GetSelectAll() || len(v.Funded.GetKeys()) != 0 {
		t.Errorf("eve sees %+v, %v; want no Space and nothing funded", v, err)
	}
}

func TestAddMemberRefusesOneWhoIsAMemberAlready(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	if err := seedShared(ctx, f); err != nil {
		t.Fatal(err)
	}
	err := f.Write(ctx, func(tx *sql.Tx) error {
		return handler.AddMember(ctx, tx, family, "ana", apiv1.Role_ROLE_MEMBER, 1)
	})
	if err == nil {
		t.Error("adding ana to family again succeeded; want it refused")
	}
	g, err := handler.Check(ctx, f, "ana", authz.ReadMemories, authz.Resource{Space: family, Owner: "ana", Chat: chat})
	if err != nil || g.Role() != apiv1.Role_ROLE_OWNER {
		t.Errorf("ana's read = %+v, %v; want it granted as the owner she was", g, err)
	}
}

func TestSignInGivesASessionTheGateAdmits(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	const user = "00000000-0000-4000-8000-000000000001"
	devices := map[string]bool{}
	for range 2 {
		token, device, err := handler.SignIn(ctx, f, user, apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		admitted, err := session.Gate(f)(ctx, connect.Spec{Procedure: apiv1connect.DeviceServiceListProcedure},
			connect.Peer{}, http.Header{"Authorization": {"Bearer " + token}})
		if want := (session.Caller{User: user, Device: device}); err != nil || session.ReadCaller(admitted) != want {
			t.Fatalf("the gate admits a SignIn token with %v; want it as %+v", err, want)
		}
		devices[device] = true
	}
	if len(devices) != 2 {
		t.Errorf("two sign-ins gave devices %v; want two", devices)
	}
}

func TestRegisterDeviceRingsTheNewDeviceAtItsToken(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	const user = "00000000-0000-4000-8000-000000000001"
	device, err := handler.RegisterDevice(ctx, f, user, apiv1.PushGateway_PUSH_GATEWAY_FCM, "fcm-1")
	if err != nil {
		t.Fatal(err)
	}
	var reg controldb.ReadPushRegistrationRow
	var devices []string
	err = f.Read(ctx, func(tx *sql.Tx) (err error) {
		q := controldb.New(tx)
		if reg, err = q.ReadPushRegistration(ctx, device); err != nil {
			return err
		}
		devices, err = q.ListRegisteredDevices(ctx, user)
		return err
	})
	want := controldb.ReadPushRegistrationRow{Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: "fcm-1"}
	if err != nil || reg != want || !slices.Equal(devices, []string{device}) {
		t.Errorf("RegisterDevice left %+v and devices %v, %v; want %+v on %s alone", reg, devices, err, want, device)
	}
}

func TestPayUntilEndsASpacesPaidPeriod(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	const space = "00000000-0000-4000-8000-00000000000a"
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).AddSpace(ctx, controldb.AddSpaceParams{
			ID: space, Name: "Family", Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE, CreatedAt: 1,
		})
	}); err != nil {
		t.Fatal(err)
	}
	for _, until := range []time.Time{
		time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC), time.Date(2029, 1, 2, 3, 4, 5, 0, time.UTC),
	} {
		if err := handler.PayUntil(ctx, f, space, until); err != nil {
			t.Fatal(err)
		}
		var ends int64
		err := f.Read(ctx, func(tx *sql.Tx) error {
			return tx.QueryRowContext(ctx, "SELECT until FROM entitlements WHERE space_id = ?", space).Scan(&ends)
		})
		if err != nil || ends != until.UnixMilli() {
			t.Errorf("after PayUntil(%v), the paid period ends at %d, %v; want %d", until, ends, err, until.UnixMilli())
		}
	}
}

func TestRegisterDevicesRingsEachOfAUsersSignedInDevices(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	var devices []string
	for _, user := range []string{"ana", "ana", "eve"} {
		_, device, err := handler.SignIn(ctx, f, user, apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		devices = append(devices, device)
	}
	var registered, others []string
	var reg controldb.ReadPushRegistrationRow
	err := f.Write(ctx, func(tx *sql.Tx) (err error) {
		if err := handler.RegisterDevices(ctx, tx, "ana", apiv1.PushGateway_PUSH_GATEWAY_FCM); err != nil {
			return err
		}
		q := controldb.New(tx)
		if registered, err = q.ListRegisteredDevices(ctx, "ana"); err != nil {
			return err
		}
		if others, err = q.ListRegisteredDevices(ctx, "eve"); err != nil {
			return err
		}
		reg, err = q.ReadPushRegistration(ctx, devices[0])
		return err
	})
	slices.Sort(registered)
	want := slices.Sorted(slices.Values(devices[:2]))
	wantReg := controldb.ReadPushRegistrationRow{Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: "token-" + devices[0]}
	if err != nil || !slices.Equal(registered, want) || len(others) != 0 || reg != wantReg {
		t.Errorf("RegisterDevices left ana's %v at %+v and eve's %v, %v; want ana's %v alone", registered, reg, others,
			err, want)
	}
}

func TestCountRingsCountsAUsersWaitingDoorbellsUntilDropRings(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	for _, user := range []string{"ana", "eve"} {
		if _, err := handler.RegisterDevice(ctx, f, user, apiv1.PushGateway_PUSH_GATEWAY_FCM, "token-"+user); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		return push.RingUser(ctx, controldb.New(tx), "ana", time.Now())
	}); err != nil {
		t.Fatal(err)
	}
	for user, want := range map[string]int{"ana": 1, "eve": 0} {
		if n, err := handler.CountRings(ctx, f, user); err != nil || n != want {
			t.Errorf("CountRings(%s) = %d, %v; want %d", user, n, err, want)
		}
	}
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		return handler.DropRings(ctx, tx)
	}); err != nil {
		t.Fatal(err)
	}
	if n, err := handler.CountRings(ctx, f, "ana"); err != nil || n != 0 {
		t.Errorf("after DropRings, CountRings(ana) = %d, %v; want 0", n, err)
	}
}

// CountCacheRows counts every row of the suggestion cache, of any Space.
func TestCountCacheRowsCountsEveryRowOfTheCache(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	if n, err := handler.CountCacheRows(ctx, f); err != nil || n != 0 {
		t.Fatalf("CountCacheRows of an empty cache = %d, %v; want 0", n, err)
	}
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		if err := controldb.New(tx).AddSpace(ctx, controldb.AddSpaceParams{ID: family, Name: "Family",
			Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE}); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "INSERT INTO suggestion_cache (space_id, canonical_id, message_id, model, prompt, "+
			"target_rev, generation, written_at) VALUES (?, 'group', 'm1', 'm', 'p', 0, 1, 2), "+
			"(?, 'group', 'm2', 'm', 'p', 0, 1, 2)", family, family)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if n, err := handler.CountCacheRows(ctx, f); err != nil || n != 2 {
		t.Errorf("CountCacheRows = %d, %v; want 2", n, err)
	}
}
