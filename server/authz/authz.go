// Package authz is the one door of Space authorization (RFC §7.6, §8.4). Check decides every action in a Space, once
// per request, inside the transaction that acts on the decision, so no change to membership or assignment can slip
// between them; Spaces is what a user sees of their own, with what is funded of theirs. Each reads the clock once,
// itself, so no caller hands either an instant, and says which it read: the Grant's At, the View's At. Whether a
// Space is paid for, and what it funds, is decided once, by the Funding query, which both read at that instant. No
// other package reads space_members or space_assignments: the queries that read them are this package's own
// (queries.sql), generated into internal/gen, so Go's internal rule lets no other package call them; and
// tools/authzcheck asks SQLite which tables each other control.db query reads. The other packages write them, each
// write behind a Check, stamped with its Grant's At, and learn of a write only how many rows it changed.
//
// A refusal is a *connect.Error made for its call: PermissionDenied, or AlreadyExists for a Space id that is someone
// else's. It says what would change the answer, and quotes nothing beyond the action. A Space that does not exist is
// refused as one the actor is no member of.
package authz

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"time"

	"connectrpc.com/connect"

	authzdb "telephone.computer/server/authz/internal/gen"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Action is what an actor asks to do. The SP-6 actions that need a role arrive with the methods that take them.
type Action int

const (
	// ReadMemories reads, through Resource.Space, the memories Resource.Owner keeps of their chat Resource.Chat: the
	// actor and the owner are members, the Space is paid for, and the owner assigned the chat to it, one by one or by
	// Select All (C17, C45, SP-3).
	ReadMemories Action = iota + 1
	// Process has the server process windows of the actor's own chat Resource.Chat: it is assigned to a paid Space the
	// actor is a member of (C153, RFC §7.3). The Grant names the funding Space: the one it was assigned to first (C48).
	Process
	// Create makes the Space Resource.Space: an id no Space holds, or the actor's own Space, whose retry then changes
	// nothing.
	Create
	// Assign assigns the actor's own chats to Resource.Space, or takes them out: any member may.
	Assign
	// SetSelectAll turns the actor's Select All in Resource.Space on or off: any member may.
	SetSelectAll
)

// Resource is what an action acts on: a Space, and for a chat's actions the chat, by its owner and chat key.
type Resource struct {
	Space       string
	Owner, Chat string
}

// Grant is what an admitted action may act through, and when it was admitted.
type Grant struct {
	// Space is the Space the action acts in; for Process, the funding Space.
	Space string
	// Role is the actor's role there, unset when Create admits an id no Space holds yet.
	Role apiv1.Role
	// SelectAll is whether the actor's Select All is on there.
	SelectAll bool
	// at is the instant Check decided at.
	at time.Time
}

// At is the instant Check decided at, which the writes acting on its decision stamp their rows and the state version
// with. Only Check sets it, so a Grant made anywhere else has none.
func (g Grant) At() time.Time { return g.at }

// Why an action is refused. Each refusal wraps one in a *connect.Error of its own.
var (
	ErrNotMember = errors.New("the caller is not a member of that Space")
	ErrNotShared = errors.New("that chat's memories are not shared with the caller in that Space: its owner has not " +
		"assigned it there, or the Space is not paid for")
	ErrNotFunded  = errors.New("the chat is in no paid Space of the caller's: assign it to one, or renew one")
	ErrSpaceTaken = errors.New("a Space with that id is someone else's: make a new id")
)

// Check decides whether actor may do action on r now, reading through tx, the transaction that then acts on the
// decision, and grants it at the instant it read the clock. A refusal is a *connect.Error; any other error is the
// database's.
func Check(ctx context.Context, tx *sql.Tx, actor string, action Action, r Resource) (Grant, error) {
	now := time.Now()
	g, err := decide(ctx, tx, actor, action, r, now)
	if err != nil {
		return Grant{}, err
	}
	g.at = now
	return g, nil
}

// decide is Check's decision at now.
func decide(ctx context.Context, tx *sql.Tx, actor string, action Action, r Resource, now time.Time) (Grant, error) {
	q := authzdb.New(tx)
	switch action {
	case ReadMemories:
		rows, err := q.Funding(ctx, authzdb.FundingParams{UserID: r.Owner, Now: now.UnixMilli()})
		if err != nil {
			return Grant{}, err
		}
		if !slices.ContainsFunc(rows, func(row authzdb.FundingRow) bool {
			return row.SpaceID == r.Space && funds(row, r.Chat)
		}) {
			return Grant{}, connect.NewError(connect.CodePermissionDenied, ErrNotShared)
		}
		g, err := membership(ctx, q, actor, r.Space)
		if errors.Is(err, ErrNotMember) {
			return Grant{}, connect.NewError(connect.CodePermissionDenied, ErrNotShared)
		}
		return g, err
	case Process:
		rows, err := q.Funding(ctx, authzdb.FundingParams{UserID: actor, Now: now.UnixMilli()})
		if err != nil {
			return Grant{}, err
		}
		first := slices.IndexFunc(rows, func(row authzdb.FundingRow) bool { return funds(row, r.Chat) })
		if first < 0 {
			return Grant{}, connect.NewError(connect.CodePermissionDenied, ErrNotFunded)
		}
		return membership(ctx, q, actor, rows[first].SpaceID)
	case Create:
		g, err := membership(ctx, q, actor, r.Space)
		switch {
		case err == nil && g.Role == apiv1.Role_ROLE_OWNER:
			return g, nil
		case errors.Is(err, ErrNotMember):
			exists, err := controldb.New(tx).SpaceExists(ctx, r.Space)
			if err != nil || exists {
				return Grant{}, refused(err, connect.CodeAlreadyExists, ErrSpaceTaken)
			}
			return Grant{Space: r.Space}, nil
		case err == nil:
			return Grant{}, connect.NewError(connect.CodeAlreadyExists, ErrSpaceTaken)
		}
		return Grant{}, err
	case Assign, SetSelectAll:
		return membership(ctx, q, actor, r.Space)
	}
	panic("authz: no such action")
}

// funds reports whether a row of Funding funds chat, by the row's kind: a Space's own row funds every chat while its
// Select All is on, and a chat's row funds the chat it names alone.
func funds(row authzdb.FundingRow, chat string) bool {
	if row.OfSpace {
		return row.Since > 0
	}
	return row.ChatKey == chat
}

// membership is actor's Grant in space, refusing one who is no member.
func membership(ctx context.Context, q *authzdb.Queries, actor, space string) (Grant, error) {
	m, err := q.Membership(ctx, authzdb.MembershipParams{SpaceID: space, UserID: actor})
	if err != nil {
		return Grant{}, refused(err, connect.CodePermissionDenied, ErrNotMember)
	}
	return Grant{Space: space, Role: m.Role, SelectAll: m.SelectAllSince > 0}, nil
}

// refused is a lookup's refusal: why, under code, when it found no row, or the database's error.
func refused(err error, code connect.Code, why error) error {
	if err == nil || errors.Is(err, sql.ErrNoRows) {
		return connect.NewError(code, why)
	}
	return err
}
