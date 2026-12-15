// Package handler gives tests the caller and Space fixtures a server handler would use.
package handler

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"time"

	"telephone.computer/server/authz"
	serverv1 "telephone.computer/server/gen/server/v1"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// AddMember seeds membership before the fixture has an actor that can obtain a Grant. An existing row fails
// the seed because authz would keep its role.
func AddMember(ctx context.Context, tx *sql.Tx, space, user string, role apiv1.Role, joined int64) error {
	res, err := tx.ExecContext(ctx, "INSERT INTO space_members (space_id, user_id, role, joined_at) VALUES (?, ?, ?, ?) "+
		"ON CONFLICT (space_id, user_id) DO NOTHING", space, user, role, joined)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		err = errAlreadyMember
	}
	return err
}

var errAlreadyMember = errors.New("handler: a member already")

// Check uses a read transaction to give authz one committed view of control.db.
func Check(ctx context.Context, control *database.File, actor string, action authz.Action, r authz.Resource) (
	g authz.Grant, err error,
) {
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		g, err = authz.Check(ctx, tx, actor, action, r)
		return err
	})
	return g, err
}

func ReadSpaces(ctx context.Context, control *database.File, user string) (v authz.SpacesView, err error) {
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		v, err = authz.ReadSpaces(ctx, tx, user)
		return err
	})
	return v, err
}

// SignIn gives each call a fresh device so tests can act as the same user from multiple devices.
func SignIn(ctx context.Context, f *database.File, user string, provider apiv1.Provider) (token, device string,
	err error,
) {
	token, device = rand.Text(), rand.Text()
	return token, device, f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		if err := q.AddUser(ctx, controldb.AddUserParams{ID: user, Provider: provider, Subject: user}); err != nil {
			return err
		}
		return q.AddDevice(ctx, controldb.AddDeviceParams{
			ID: device, UserID: user, Session: digest.Sum(digest.Session, token),
			Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1",
		})
	})
}

// RegisterDevice seeds the registration that the handler would write after proving the token at gateway.
func RegisterDevice(ctx context.Context, f *database.File, user string, gateway apiv1.PushGateway, token string) (
	device string, err error,
) {
	_, device, err = SignIn(ctx, f, user, apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		return "", err
	}
	return device, f.Write(ctx, func(tx *sql.Tx) error {
		_, err := controldb.New(tx).SetPushRegistration(ctx, controldb.SetPushRegistrationParams{
			DeviceID: device, Gateway: gateway, Token: token,
		})
		return err
	})
}

// PayUntil seeds a paid period without contacting a store. Call it before reading state because it leaves
// member state versions alone.
func PayUntil(ctx context.Context, f *database.File, space string, until time.Time) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "INSERT INTO entitlements (space_id, until) VALUES (?, ?) "+
			"ON CONFLICT (space_id) DO UPDATE SET until = excluded.until", space, until.UnixMilli())
		return err
	})
}

// AssignChat seeds an assignment of owner's chat to space, as no product code but authz's writes adds one.
func AssignChat(ctx context.Context, tx *sql.Tx, space, owner, chat string, at int64) error {
	_, err := tx.ExecContext(ctx, "INSERT INTO space_assignments (space_id, owner_id, chat_key, assigned_at) "+
		"VALUES (?, ?, ?, ?)", space, owner, chat, at)
	return err
}

// RegisterDevices seeds a registration at gateway for each of user's signed-in devices, at the token "token-" and the
// device's id, as the handler writes once each proves its token.
func RegisterDevices(ctx context.Context, tx *sql.Tx, user string, gateway apiv1.PushGateway) error {
	q := controldb.New(tx)
	devices, err := q.ListUserDevices(ctx, user)
	if err != nil {
		return err
	}
	for _, d := range devices {
		if _, err := q.SetPushRegistration(ctx, controldb.SetPushRegistrationParams{
			DeviceID: d.ID, Gateway: gateway, Token: "token-" + d.ID,
		}); err != nil {
			return err
		}
	}
	return nil
}

// CountRings counts the doorbells for the server's own changes waiting for user's devices, the ones push.RingUser
// schedules.
func CountRings(ctx context.Context, f *database.File, user string) (n int, err error) {
	err = f.Read(ctx, func(tx *sql.Tx) error {
		return tx.QueryRowContext(ctx, "SELECT count(*) FROM deferred AS d JOIN devices AS v ON d.key = v.id || '/' "+
			"WHERE d.kind = ? AND v.user_id = ?", serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, user).Scan(&n)
	})
	return n, err
}

// DropRings deletes every waiting doorbell, as the deferred ticker does once it has sent them, so a test counts only the
// ones its own call schedules.
func DropRings(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, "DELETE FROM deferred WHERE kind = ?", serverv1.DeferredKind_DEFERRED_KIND_DOORBELL)
	return err
}

// CountCacheRows counts the suggestion cache's rows in f, valid or not, whatever their Space: what a test of a delete
// reads to see that the delete took them.
func CountCacheRows(ctx context.Context, f *database.File) (n int, err error) {
	err = f.Read(ctx, func(tx *sql.Tx) error {
		return tx.QueryRowContext(ctx, "SELECT count(*) FROM suggestion_cache").Scan(&n)
	})
	return n, err
}
