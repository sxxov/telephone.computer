package authz

import (
	"context"
	"database/sql"
	"slices"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	authzdb "telephone.computer/server/authz/internal/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// SpacesView is what a user sees of the Spaces they are a member of at an instant, as GetState answers it.
type SpacesView struct {
	// Spaces is each Space, oldest first: with every member and the user's role, the chats the user assigned to it one
	// by one, their Select All, its paid period while it is paid for, its colour and memory import, and, to its owner
	// and admins, its live invites and link and its pending join requests.
	Spaces []*apiv1.Space
	// Invitations is the live invites to the email the user last signed in with, to Spaces they are no member of.
	Invitations []*apiv1.Invitation
	// Funded is what Check admits Process for at that instant: Select All, when the user's is on in a Space paid for,
	// or else the chats they assigned one by one to one.
	Funded *apiv1.FundedChats
	// Until is the earliest instant the view changes with no write: the end of a paid period, an invite or a link it
	// counts; zero when none it counts has an end.
	Until time.Time
	// At is the instant ReadSpaces read the clock at, which the view holds at.
	At time.Time
}

// ReadSpaces returns what user sees now of the Spaces they are a member of, and the invites to them, reading
// through tx, at the instant it reads the clock. It decides nothing: a member sees their Spaces' members and their
// own assignments alone, an owner or admin the invites and requests too, and which Spaces are paid for, and what
// they fund, are the rows of ListFunding that Check reads too.
func ReadSpaces(ctx context.Context, tx *sql.Tx, user string) (SpacesView, error) {
	now := time.Now()
	q := authzdb.New(tx)
	rows, err := q.ListUserSpaces(ctx, user)
	if err != nil {
		return SpacesView{}, err
	}
	members, err := q.ListUserSpaceMembers(ctx, user)
	if err != nil {
		return SpacesView{}, err
	}
	assigned, err := q.ListUserAssignments(ctx, user)
	if err != nil {
		return SpacesView{}, err
	}
	funding, err := q.ListFunding(ctx, authzdb.ListFundingParams{UserID: user, Now: now.UnixMilli()})
	if err != nil {
		return SpacesView{}, err
	}
	v := SpacesView{Spaces: make([]*apiv1.Space, 0, len(rows)), Funded: &apiv1.FundedChats{}, At: now}
	byID := make(map[string]*apiv1.Space, len(rows))
	for _, row := range rows {
		s := &apiv1.Space{
			Id: row.ID, Name: row.Name, Plan: row.Plan, Color: row.Color, Role: row.Role,
			SelectAll: row.SelectAllSince > 0, History: &apiv1.HistoryImport{Paused: row.HistoryPaused},
		}
		if row.HistoryContinuedAt > 0 {
			s.History.ContinuedAt = timestamppb.New(time.UnixMilli(row.HistoryContinuedAt))
		}
		v.Spaces = append(v.Spaces, s)
		byID[row.ID] = s
	}
	if err := v.addManaged(ctx, q, user, now, byID); err != nil {
		return SpacesView{}, err
	}
	for _, m := range members {
		byID[m.SpaceID].Members = append(byID[m.SpaceID].Members, &apiv1.SpaceMember{
			UserId: m.UserID, Role: m.Role, JoinedAt: timestamppb.New(time.UnixMilli(m.JoinedAt)),
		})
	}
	for _, a := range assigned {
		byID[a.SpaceID].Chats = append(byID[a.SpaceID].Chats, a.ChatKey)
	}
	var keys []string
	for _, row := range funding {
		if !row.OfSpace {
			keys = append(keys, row.ChatKey)
			continue
		}
		// the Space's own row: the Space is paid, until Until if the row has one
		paid := &apiv1.Entitlement{}
		if row.Until.Valid {
			paid.Until = v.countEnd(row.Until.Int64)
		}
		byID[row.SpaceID].Entitlement = paid
		v.Funded.SelectAll = v.Funded.SelectAll || isFunded(row, "") // the row funds every chat, a chat named by none too
	}
	if !v.Funded.SelectAll {
		slices.Sort(keys)
		v.Funded.Keys = slices.Compact(keys)
	}
	invitations, err := q.ListInvitations(ctx, authzdb.ListInvitationsParams{UserID: user, Now: now.UnixMilli()})
	if err != nil {
		return SpacesView{}, err
	}
	for _, i := range invitations {
		v.Invitations = append(v.Invitations, &apiv1.Invitation{
			Id: i.ID, SpaceId: i.SpaceID, SpaceName: i.Name, ExpiresAt: v.countEnd(i.ExpiresAt),
		})
	}
	return v, nil
}

// addManaged adds to each Space in byID that user is its owner or an admin of its live invites and link and its pending
// join requests, as they stand at now.
func (v *SpacesView) addManaged(ctx context.Context, q *authzdb.Queries, user string, now time.Time,
	byID map[string]*apiv1.Space,
) error {
	invites, err := q.ListManagedInvites(ctx, authzdb.ListManagedInvitesParams{UserID: user, Now: now.UnixMilli()})
	if err != nil {
		return err
	}
	for _, i := range invites {
		byID[i.SpaceID].Invites = append(byID[i.SpaceID].Invites, &apiv1.SpaceInvite{
			Id: i.ID, Email: i.Email, ExpiresAt: v.countEnd(i.ExpiresAt),
		})
	}
	links, err := q.ListManagedLinks(ctx, authzdb.ListManagedLinksParams{UserID: user, Now: now.UnixMilli()})
	if err != nil {
		return err
	}
	for _, l := range links {
		byID[l.SpaceID].LinkExpiresAt = v.countEnd(l.ExpiresAt)
	}
	requests, err := q.ListManagedJoinRequests(ctx, user)
	if err != nil {
		return err
	}
	for _, r := range requests {
		byID[r.SpaceID].JoinRequests = append(byID[r.SpaceID].JoinRequests, &apiv1.SpaceJoinRequest{
			UserId: r.UserID, RequestedAt: timestamppb.New(time.UnixMilli(r.RequestedAt)),
		})
	}
	return nil
}

// countEnd counts an instant the view stops holding at, in Unix milliseconds, which it counts toward Until.
func (v *SpacesView) countEnd(at int64) *timestamppb.Timestamp {
	until := time.UnixMilli(at)
	if v.Until.IsZero() || until.Before(v.Until) {
		v.Until = until
	}
	return timestamppb.New(until)
}

// DepartSpaces deletes user's account through tx, the deletion's transaction, by calling leave, which removes their
// memberships through the cascade. Every Space they are in must grant them Leave first, so an owner is refused as
// Leave refuses them, FailedPrecondition wrapping ErrOwnerStays, until they transfer the Space or delete it (C126,
// ID-5). After leave it moves the state of the members left in each, at its Grant's instant, so the others learn they
// left and no doorbell rings a device the deletion removed.
func DepartSpaces(ctx context.Context, tx *sql.Tx, user string, leave func() error) error {
	spaces, err := authzdb.New(tx).ListUserSpaces(ctx, user)
	if err != nil {
		return err
	}
	grants := make([]Grant, 0, len(spaces))
	for _, s := range spaces {
		g, err := Check(ctx, tx, user, Leave, Resource{Space: s.ID})
		if err != nil {
			return err
		}
		grants = append(grants, g)
	}
	if err := leave(); err != nil {
		return err
	}
	for _, g := range grants {
		if err := BumpMembers(ctx, tx, g.Space(), g.At()); err != nil {
			return err
		}
	}
	return nil
}

// DeleteSpace deletes g's Space, and with it its members, assignments, invites, link, requests and entitlement.
func DeleteSpace(ctx context.Context, tx *sql.Tx, g Grant) (bool, error) {
	n, err := authzdb.New(tx).DeleteSpace(ctx, g.d.space)
	return n > 0, err
}
