// Package authztest asks server/authz in other packages' tests what it decides and shows, as a handler asks it: Check
// runs authz.Check, and Spaces authz.Spaces, each in a read transaction of control.db.
package authztest

import (
	"context"
	"database/sql"

	"telephone.computer/server/authz"
	"telephone.computer/shared/sqltx"
)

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
