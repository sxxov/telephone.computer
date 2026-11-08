// Package authztest asks server/authz in other packages' tests what it decides and shows, as a handler asks it: Check
// runs authz.Check, and Spaces authz.Spaces, each in a read transaction of control.db, at an instant the test chooses,
// which product code cannot (authz.Moment).
package authztest

import (
	"context"
	"database/sql"
	"time"

	"telephone.computer/server/authz"
	"telephone.computer/server/authz/internal/moment"
	"telephone.computer/shared/sqltx"
)

// Check runs authz.Check for actor's action on r at the moment at in a read transaction of control.db, open as
// control, and returns its Grant or its refusal.
func Check(ctx context.Context, control *sqltx.File, actor string, action authz.Action, r authz.Resource,
	at time.Time,
) (g authz.Grant, err error) {
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		g, err = authz.Check(ctx, tx, actor, action, r, moment.At(at))
		return err
	})
	return g, err
}

// Spaces runs authz.Spaces for user at the moment at in a read transaction of control.db, open as control, and
// returns what user sees then.
func Spaces(ctx context.Context, control *sqltx.File, user string, at time.Time) (v authz.View, err error) {
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		v, err = authz.Spaces(ctx, tx, user, moment.At(at))
		return err
	})
	return v, err
}
