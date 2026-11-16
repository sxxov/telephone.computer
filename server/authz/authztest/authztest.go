// Package authztest asks server/authz in other packages' tests what it decides and shows, as a handler asks it: Check
// runs authz.Check, and Spaces authz.Spaces, each in a read transaction of control.db. Member writes the membership
// those tests start from.
package authztest

import (
	"context"
	"database/sql"
	"errors"

	"telephone.computer/server/authz"
	authzdb "telephone.computer/server/authz/internal/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sqltx"
)

// Member adds user to space as role, joined at joined in Unix milliseconds, in tx, through authz's own AddMember: a
// fixture, since no product code but authz's writes adds a member. A user who is a member already fails it, since
// AddMember would keep their role and write nothing.
func Member(ctx context.Context, tx *sql.Tx, space, user string, role apiv1.Role, joined int64) error {
	n, err := authzdb.New(tx).AddMember(ctx, authzdb.AddMemberParams{
		SpaceID: space, UserID: user, Role: role, JoinedAt: joined,
	})
	if err == nil && n == 0 {
		err = errMember
	}
	return err
}

// errMember is Member's refusal of a user who is a member already.
var errMember = errors.New("authztest: a member already")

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
