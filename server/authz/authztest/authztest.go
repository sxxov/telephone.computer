// Package authztest asks server/authz in other packages' tests what it decides and shows, as a handler asks it: Check
// runs authz.Check, and Spaces authz.Spaces, each in a read transaction of control.db. Member writes the membership
// those tests start from.
package authztest

import (
	"context"
	"database/sql"

	"telephone.computer/server/authz"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sqltx"
)

// Member adds user to space as role, joined at joined in Unix milliseconds, in tx: a fixture, since no product code
// but authz's writes adds a member.
func Member(ctx context.Context, tx *sql.Tx, space, user string, role apiv1.Role, joined int64) error {
	_, err := tx.ExecContext(ctx, "INSERT INTO space_members (space_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)",
		space, user, role, joined)
	return err
}

// Check runs authz.Check for actor's action on r in a read transaction of control.db, open as control, and returns
// its Grant or its refusal.
func Check(ctx context.Context, control *sqltx.File, actor string, action authz.Action, r authz.Resource) (
	g authz.Grant, err error,
) {
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		g, err = authz.Check(ctx, tx, actor, action, r)
		return err
	})
	return g, err
}

// Spaces runs authz.Spaces for user in a read transaction of control.db, open as control, and returns what user sees.
func Spaces(ctx context.Context, control *sqltx.File, user string) (v authz.View, err error) {
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		v, err = authz.Spaces(ctx, tx, user)
		return err
	})
	return v, err
}
