// Package authz is the one door of Space authorization (RFC §7.6, §8.4). Check decides every action in a Space, once
// per request, inside the transaction that acts on the decision, so no change to membership or assignment can slip
// between them; ReadSpaces returns what a user sees of their own, with what is funded of theirs. Each reads the clock
// once, itself, so no caller hands either an instant, and says which it read: the Grant's At, the View's At. Whether a
// Space is paid for, and what it funds, is decided once, by the ListFunding query, which both read at that instant.
//
// No other package reads or writes space_members or space_assignments: the queries that touch them are this package's
// own (queries.sql), generated into internal/gen, so Go's internal rule lets no other package call them; and
// tools/lint/door asks SQLite which tables each other control.db query reads. Every write to them is a function here
// that takes the Grant of the action it carries out (writes.go). A Grant holds its decision by a pointer only Check
// sets, so the zero Grant, the only one another package can write, holds none: no package but this one can grant.
//
// A refusal is a *connect.Error made for its call: PermissionDenied for a role or membership the action needs,
// FailedPrecondition for a state of the Space that must change first, or AlreadyExists for a Space id that is someone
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

// Action is what an actor asks to do. Each is admitted by one rule of SP-6's (docs/product.md), which its comment
// states.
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
	// Update renames or recolours Resource.Space: its owner or an admin may.
	Update
	// Invite invites people to Resource.Space by email: its owner or an admin may, while it is paid for (SP-5).
	Invite
	// ManageInvites revokes an invite, makes or revokes the invite link, or declines a join request in Resource.Space:
	// its owner or an admin may.
	ManageInvites
	// AcceptJoinRequest makes Resource.Member a member of Resource.Space: its owner or an admin may, while the Space
	// has a free seat (BI-3). The Grant's Target is Resource.Member's role, unset while they are no member.
	AcceptJoinRequest
	// Join makes the actor a member of Resource.Space, by an invite the caller checked: while it has a free seat
	// (BI-3). A member already is granted with their role.
	Join
	// RequestToJoin asks to join Resource.Space, through a link the caller checked: anyone may. A member already is
	// granted with their role.
	RequestToJoin
	// Leave takes the actor out of Resource.Space: any member but the owner, who transfers ownership or deletes it
	// first (SP-6: the last owner cannot leave).
	Leave
	// RemoveMember takes Resource.Member out of Resource.Space: its owner or an admin may remove a member, the owner
	// alone an admin, and no one the owner. One who is no member is granted, with Target unset.
	RemoveMember
	// SetRole makes Resource.Member an admin or a member: the owner alone may, of a member other than the owner.
	SetRole
	// TransferOwnership makes Resource.Member the owner of Resource.Space: the owner alone may, to a member.
	TransferOwnership
	// Delete deletes Resource.Space: its owner alone may.
	Delete
	// ChangePlan has a store purchase pay for Resource.Space, which sets its plan: its owner alone, who holds the
	// store subscription, may (SP-6).
	ChangePlan
	// SeeUsage sees Resource.Space's plan, seats and members: its owner or an admin may, read-only.
	SeeUsage
	// ManageHistory pauses, resumes or continues Resource.Space's memory import (HI-3): its owner or an admin may.
	ManageHistory
)

// Resource is what an action acts on: a Space; for a chat's actions the chat, by its owner and chat key; and for a
// member's actions the member, by user id.
type Resource struct {
	Space       string
	Owner, Chat string
	Member      string
}

// Grant is what an admitted action may act through, and when it was admitted. Only Check makes one that holds a
// decision; the zero Grant, the only one another package can write, holds none, so its getters and every write fail on
// nil through it. A caller reads a Grant only once Check returned no error.
type Grant struct{ d *decision }

// decision is what Check decided, and when.
type decision struct {
	actor     string
	space     string
	role      apiv1.Role
	selectAll bool
	target    apiv1.Role
	at        time.Time
}

// Space is the Space the action acts in; for Process, the funding Space.
func (g Grant) Space() string { return g.d.space }

// Role is the actor's role there, unset when they are no member: Create of an id no Space holds yet, Join or
// RequestToJoin by one who is no member yet.
func (g Grant) Role() apiv1.Role { return g.d.role }

// SelectAll is whether the actor's Select All is on there.
func (g Grant) SelectAll() bool { return g.d.selectAll }

// Target is the role of the member a member's action names (Resource.Member), unset while they are no member.
func (g Grant) Target() apiv1.Role { return g.d.target }

// At is the instant Check decided at, which the writes acting on its decision stamp their rows and the state version
// with.
func (g Grant) At() time.Time { return g.d.at }

// Why an action is refused. Each refusal wraps one in a *connect.Error of its own.
var (
	ErrNotMember = errors.New("the caller is not a member of that Space")
	ErrNotShared = errors.New("that chat's memories are not shared with the caller in that Space: its owner has not " +
		"assigned it there, or the Space is not paid for")
	ErrNotFunded  = errors.New("the chat is in no paid Space of the caller's: assign it to one, or renew one")
	ErrSpaceTaken = errors.New("a Space with that id is someone else's: make a new id")
	ErrNotManager = errors.New("only the Space's owner or an admin may do that")
	ErrNotOwner   = errors.New("only the Space's owner may do that")
	ErrOwnerStays = errors.New("the Space's owner cannot leave or be removed, and keeps their role: transfer " +
		"ownership to another member, or delete the Space")
	ErrNotPaid = errors.New("the Space is not paid for: invite once its plan is active")
	ErrNoSeat  = errors.New("the Space's plan has no free seat: its owner upgrades it, or removes a member")
	ErrNoSuch  = errors.New("that person is not a member of the Space")
)

// Check decides whether actor may do action on r now, reading through tx, the transaction that then acts on the
// decision, and grants it at the instant it read the clock. A refusal is a *connect.Error; any other error is the
// database's.
func Check(ctx context.Context, tx *sql.Tx, actor string, action Action, r Resource) (Grant, error) {
	now := time.Now()
	d, err := decide(ctx, tx, actor, action, r, now)
	if err != nil {
		return Grant{}, err
	}
	d.actor, d.at = actor, now
	return Grant{&d}, nil
}

// decide is Check's decision at now.
func decide(ctx context.Context, tx *sql.Tx, actor string, action Action, r Resource, now time.Time) (decision, error) {
	q := authzdb.New(tx)
	switch action {
	case ReadMemories, Process:
		return decideFunded(ctx, q, actor, action, r, now)
	case Create:
		g, err := decideMembership(ctx, q, actor, r.Space)
		switch {
		case err == nil && g.role == apiv1.Role_ROLE_OWNER:
			return g, nil
		case errors.Is(err, ErrNotMember):
			exists, err := controldb.New(tx).CheckSpaceExists(ctx, r.Space)
			if err != nil || exists {
				return decision{}, refuseLookup(err, connect.CodeAlreadyExists, ErrSpaceTaken)
			}
			return decision{space: r.Space}, nil
		case err == nil:
			return decision{}, connect.NewError(connect.CodeAlreadyExists, ErrSpaceTaken)
		}
		return decision{}, err
	case Assign, SetSelectAll:
		return decideMembership(ctx, q, actor, r.Space)
	case Update, ManageInvites, SeeUsage, ManageHistory:
		return decideManager(ctx, q, actor, r.Space)
	case Invite, AcceptJoinRequest, Join, RequestToJoin:
		return decideJoining(ctx, q, actor, action, r, now)
	case Leave, RemoveMember, SetRole, TransferOwnership:
		return decideMembersRole(ctx, q, actor, action, r)
	case Delete, ChangePlan:
		return decideOwner(ctx, q, actor, r.Space)
	}
	panic("authz: no such action")
}

// decideFunded decides ReadMemories and Process: what the Spaces paid for at now fund.
func decideFunded(ctx context.Context, q *authzdb.Queries, actor string, action Action, r Resource, now time.Time) (decision,
	error,
) {
	if action == ReadMemories {
		rows, err := q.ListFunding(ctx, authzdb.ListFundingParams{UserID: r.Owner, Now: now.UnixMilli()})
		if err != nil {
			return decision{}, err
		}
		if !slices.ContainsFunc(rows, func(row authzdb.ListFundingRow) bool {
			return row.SpaceID == r.Space && isFunded(row, r.Chat)
		}) {
			return decision{}, connect.NewError(connect.CodePermissionDenied, ErrNotShared)
		}
		g, err := decideMembership(ctx, q, actor, r.Space)
		if errors.Is(err, ErrNotMember) {
			return decision{}, connect.NewError(connect.CodePermissionDenied, ErrNotShared)
		}
		return g, err
	}
	rows, err := q.ListFunding(ctx, authzdb.ListFundingParams{UserID: actor, Now: now.UnixMilli()})
	if err != nil {
		return decision{}, err
	}
	first := slices.IndexFunc(rows, func(row authzdb.ListFundingRow) bool { return isFunded(row, r.Chat) })
	if first < 0 {
		return decision{}, connect.NewError(connect.CodePermissionDenied, ErrNotFunded)
	}
	return decideMembership(ctx, q, actor, rows[first].SpaceID)
}

// decideJoining decides the actions that bring someone in: Invite, AcceptJoinRequest, Join and RequestToJoin.
func decideJoining(ctx context.Context, q *authzdb.Queries, actor string, action Action, r Resource, now time.Time) (decision,
	error,
) {
	if action == Invite {
		g, err := decideManager(ctx, q, actor, r.Space)
		if err != nil {
			return decision{}, err
		}
		rows, err := q.ListFunding(ctx, authzdb.ListFundingParams{UserID: actor, Now: now.UnixMilli()})
		if err != nil {
			return decision{}, err
		}
		if !slices.ContainsFunc(rows, func(row authzdb.ListFundingRow) bool { return row.OfSpace && row.SpaceID == g.space }) {
			return decision{}, connect.NewError(connect.CodeFailedPrecondition, ErrNotPaid)
		}
		return g, nil
	}
	if action == AcceptJoinRequest {
		g, err := decideManager(ctx, q, actor, r.Space)
		if err != nil {
			return decision{}, err
		}
		if g.target, err = readRole(ctx, q, r.Space, r.Member); err != nil || g.target != apiv1.Role_ROLE_UNSPECIFIED {
			return g, err
		}
		return g, checkSeat(ctx, q, r.Space)
	}
	g, err := decideMembership(ctx, q, actor, r.Space)
	if !errors.Is(err, ErrNotMember) {
		return g, err
	}
	g = decision{space: r.Space}
	if action == Join {
		return g, checkSeat(ctx, q, r.Space)
	}
	return g, nil
}

// decideMembersRole decides the actions that take someone out or change a role: Leave, RemoveMember, SetRole and
// TransferOwnership.
func decideMembersRole(ctx context.Context, q *authzdb.Queries, actor string, action Action, r Resource) (decision, error) {
	if action == Leave {
		g, err := decideMembership(ctx, q, actor, r.Space)
		if err == nil && g.role == apiv1.Role_ROLE_OWNER {
			return decision{}, connect.NewError(connect.CodeFailedPrecondition, ErrOwnerStays)
		}
		return g, err
	}
	check := decideOwner
	if action == RemoveMember {
		check = decideManager
	}
	g, err := check(ctx, q, actor, r.Space)
	if err != nil {
		return decision{}, err
	}
	if g.target, err = readRole(ctx, q, r.Space, r.Member); err != nil {
		return decision{}, err
	}
	switch {
	case action == RemoveMember && g.target == apiv1.Role_ROLE_OWNER:
		return decision{}, connect.NewError(connect.CodeFailedPrecondition, ErrOwnerStays)
	case action == RemoveMember && g.target == apiv1.Role_ROLE_ADMIN && g.role != apiv1.Role_ROLE_OWNER:
		return decision{}, connect.NewError(connect.CodePermissionDenied, ErrNotOwner)
	case action == RemoveMember:
		return g, nil
	case g.target == apiv1.Role_ROLE_UNSPECIFIED:
		return decision{}, connect.NewError(connect.CodeFailedPrecondition, ErrNoSuch)
	case action == SetRole && g.target == apiv1.Role_ROLE_OWNER:
		return decision{}, connect.NewError(connect.CodeFailedPrecondition, ErrOwnerStays)
	}
	return g, nil
}

// isFunded reports whether a row of ListFunding funds chat, by the row's kind: a Space's own row funds every chat while
// its Select All is on, and a chat's row funds that chat.
func isFunded(row authzdb.ListFundingRow, chat string) bool {
	if row.OfSpace {
		return row.Since > 0
	}
	return row.ChatKey == chat
}

// decideMembership decides actor's decision in space, refusing one who is no member.
func decideMembership(ctx context.Context, q *authzdb.Queries, actor, space string) (decision, error) {
	m, err := q.ReadMembership(ctx, authzdb.ReadMembershipParams{SpaceID: space, UserID: actor})
	if err != nil {
		return decision{}, refuseLookup(err, connect.CodePermissionDenied, ErrNotMember)
	}
	return decision{space: space, role: m.Role, selectAll: m.SelectAllSince > 0}, nil
}

// decideManager decides actor's decision in space, refusing one who is neither its owner nor an admin.
func decideManager(ctx context.Context, q *authzdb.Queries, actor, space string) (decision, error) {
	g, err := decideMembership(ctx, q, actor, space)
	if err == nil && g.role != apiv1.Role_ROLE_OWNER && g.role != apiv1.Role_ROLE_ADMIN {
		return decision{}, connect.NewError(connect.CodePermissionDenied, ErrNotManager)
	}
	return g, err
}

// decideOwner decides actor's decision in space, refusing one who is not its owner.
func decideOwner(ctx context.Context, q *authzdb.Queries, actor, space string) (decision, error) {
	g, err := decideMembership(ctx, q, actor, space)
	if err == nil && g.role != apiv1.Role_ROLE_OWNER {
		return decision{}, connect.NewError(connect.CodePermissionDenied, ErrNotOwner)
	}
	return g, err
}

// readRole reads user's role in space, unset while they are no member.
func readRole(ctx context.Context, q *authzdb.Queries, space, user string) (apiv1.Role, error) {
	m, err := q.ReadMembership(ctx, authzdb.ReadMembershipParams{SpaceID: space, UserID: user})
	if errors.Is(err, sql.ErrNoRows) {
		return apiv1.Role_ROLE_UNSPECIFIED, nil
	}
	return m.Role, err
}

// checkSeat refuses a newcomer to space while its members fill its plan's seats (BI-3), as they may after a downgrade.
func checkSeat(ctx context.Context, q *authzdb.Queries, space string) error {
	s, err := q.ReadSpaceSeats(ctx, space)
	if err != nil {
		return err
	}
	if n := CountSeats(s.Plan); n > 0 && s.Members >= int64(n) {
		return connect.NewError(connect.CodeFailedPrecondition, ErrNoSeat)
	}
	return nil
}

// CountSeats counts how many members plan allows, including its owner (BI-1, BI-3). Zero means no fixed seat limit.
func CountSeats(plan apiv1.Plan) int {
	return plan.Seats()
}

// refuseLookup returns a lookup's refusal: why, under code, when it found no row, or the database's error.
func refuseLookup(err error, code connect.Code, why error) error {
	if err == nil || errors.Is(err, sql.ErrNoRows) {
		return connect.NewError(code, why)
	}
	return err
}

// CountSeated is the plan of g's Space and how many members it has, as SeeUsage shows them: a read of space_members,
// which only this package makes.
func CountSeated(ctx context.Context, tx *sql.Tx, g Grant) (apiv1.Plan, int64, error) {
	s, err := authzdb.New(tx).ReadSpaceSeats(ctx, g.d.space)
	return s.Plan, s.Members, err
}
