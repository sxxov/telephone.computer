// Package handler asks server/authz in other packages' tests what it decides and shows, as a handler asks it: Check
// runs authz.Check, and Spaces authz.ReadSpaces, each in a read transaction of control.db. Member writes the membership
// those tests start from.
package handler

import (
	"context"
	"database/sql"
	"errors"

	"telephone.computer/server/authz"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// AddMember adds user to space as role, joined at joined in Unix milliseconds, in tx. It is a fixture, and it writes
// the row itself: only authz's own writes add a member, each behind a Grant a fixture has no actor for, and Go keeps
// authz's queries to authz. Its SQL is authz's AddMember's, with the same values in the same order, so authz reads the
// row as its own. A user who is a member already fails it, since AddMember would keep their role and write nothing.
func AddMember(ctx context.Context, tx *sql.Tx, space, user string, role apiv1.Role, joined int64) error {
	res, err := tx.ExecContext(ctx, "INSERT INTO space_members (space_id, user_id, role, joined_at) VALUES (?, ?, ?, ?) "+
		"ON CONFLICT (space_id, user_id) DO NOTHING", space, user, role, joined)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		err = errMember
	}
	return err
}

// errMember is Member's refusal of a user who is a member already.
var errMember = errors.New("handler: a member already")

// Check runs authz.Check for actor's action on r in a read transaction of control.db, open as control, and returns
// its Grant or its refusal.
func Check(ctx context.Context, control *database.File, actor string, action authz.Action, r authz.Resource) (
	g authz.Grant, err error,
) {
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		g, err = authz.Check(ctx, tx, actor, action, r)
		return err
	})
	return g, err
}

// ListSpaces runs authz.ListSpaces for user in a read transaction of control.db, open as control, and returns what user
// sees.
func ListSpaces(ctx context.Context, control *database.File, user string) (v authz.SpacesView, err error) {
	err = control.Read(ctx, func(tx *sql.Tx) (err error) {
		v, err = authz.ReadSpaces(ctx, tx, user)
		return err
	})
	return v, err
}
