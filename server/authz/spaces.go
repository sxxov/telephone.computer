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

// View is what a user sees of the Spaces they are a member of at an instant, as GetState answers it.
type View struct {
	// Spaces is each Space, oldest first: with every member and the user's role, the chats the user assigned to it one
	// by one, their Select All, and its paid period while it is paid for.
	Spaces []*apiv1.Space
	// Funded is what Check admits Process for at that instant: Select All, when the user's is on in a Space paid for,
	// or else the chats they assigned one by one to one.
	Funded *apiv1.FundedChats
	// Until is the earliest end of a paid period the view counts, zero when none it counts has an end.
	Until time.Time
	// At is the instant Spaces read the clock at, which the view holds at.
	At time.Time
}

// Spaces returns what user sees now of the Spaces they are a member of, reading through tx, at the instant it reads
// the clock. It decides nothing: a member sees their Spaces' members and their own assignments alone, and which
// Spaces are paid for, and what they fund, are the rows of Funding that Check reads too.
func Spaces(ctx context.Context, tx *sql.Tx, user string) (View, error) {
	now := time.Now()
	q := authzdb.New(tx)
	rows, err := q.UserSpaces(ctx, user)
	if err != nil {
		return View{}, err
	}
	members, err := q.UserSpaceMembers(ctx, user)
	if err != nil {
		return View{}, err
	}
	assigned, err := q.UserAssignments(ctx, user)
	if err != nil {
		return View{}, err
	}
	funding, err := q.Funding(ctx, authzdb.FundingParams{UserID: user, Now: now.UnixMilli()})
	if err != nil {
		return View{}, err
	}
	v := View{Spaces: make([]*apiv1.Space, 0, len(rows)), Funded: &apiv1.FundedChats{}, At: now}
	byID := make(map[string]*apiv1.Space, len(rows))
	for _, row := range rows {
		s := &apiv1.Space{Id: row.ID, Name: row.Name, Plan: row.Plan, Role: row.Role, SelectAll: row.SelectAllSince > 0}
		v.Spaces = append(v.Spaces, s)
		byID[row.ID] = s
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
		// the Space's own row: it is paid for now
		paid := &apiv1.Entitlement{}
		if row.Until.Valid {
			until := time.UnixMilli(row.Until.Int64)
			paid.Until = timestamppb.New(until)
			if v.Until.IsZero() || until.Before(v.Until) {
				v.Until = until
			}
		}
		byID[row.SpaceID].Entitlement = paid
		v.Funded.SelectAll = v.Funded.SelectAll || funds(row, "") // the row funds every chat, a chat named by none too
	}
	if !v.Funded.SelectAll {
		slices.Sort(keys)
		v.Funded.Keys = slices.Compact(keys)
	}
	return v, nil
}
