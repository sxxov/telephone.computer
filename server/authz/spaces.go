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

// View is what a user sees of the Spaces they are a member of at a moment, as GetState answers it.
type View struct {
	// Spaces is each Space, oldest first: with every member and the user's role, the chats the user assigned to it one
	// by one, their Select All, and its paid period while it is paid for.
	Spaces []*apiv1.Space
	// Funded is what Check admits Process for at that moment: Select All, when the user's is on in a Space paid for,
	// or else the chats they assigned one by one to one.
	Funded *apiv1.FundedChats
	// Until is the earliest end of a paid period the view counts, zero when none it counts has an end. Given the rows
	// it read, which a write changes only with the user's state version, Until alone decides which Spaces are paid for
	// and so what is funded: a Space is paid for while its end is unset or at Until or later.
	Until time.Time
}

// Spaces returns what user sees at now of the Spaces they are a member of, reading through tx. It decides nothing
// Check does not: a member sees their Spaces' members and their own assignments alone, and what is funded is what
// Check admits Process for at now, a paid Space's chats, as FundingSpace counts them.
func Spaces(ctx context.Context, tx *sql.Tx, user string, now time.Time) (View, error) {
	q := authzdb.New(tx)
	rows, err := q.UserSpaces(ctx, authzdb.UserSpacesParams{UserID: user, Now: now.UnixMilli()})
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
	v := View{Spaces: make([]*apiv1.Space, 0, len(rows)), Funded: &apiv1.FundedChats{}}
	byID := make(map[string]*apiv1.Space, len(rows))
	for _, row := range rows {
		s := &apiv1.Space{Id: row.ID, Name: row.Name, Plan: row.Plan, Role: row.Role, SelectAll: row.SelectAllSince > 0}
		if row.Paid {
			s.Entitlement = &apiv1.Entitlement{}
			v.Funded.SelectAll = v.Funded.SelectAll || s.SelectAll
			if row.Until.Valid {
				until := time.UnixMilli(row.Until.Int64)
				s.Entitlement.Until = timestamppb.New(until)
				if v.Until.IsZero() || until.Before(v.Until) {
					v.Until = until
				}
			}
		}
		v.Spaces = append(v.Spaces, s)
		byID[row.ID] = s
	}
	for _, m := range members {
		byID[m.SpaceID].Members = append(byID[m.SpaceID].Members, &apiv1.SpaceMember{
			UserId: m.UserID, Role: m.Role, JoinedAt: timestamppb.New(time.UnixMilli(m.JoinedAt)),
		})
	}
	for _, a := range assigned {
		s := byID[a.SpaceID]
		s.Chats = append(s.Chats, a.ChatKey)
		if s.Entitlement != nil && !v.Funded.SelectAll {
			v.Funded.Keys = append(v.Funded.Keys, a.ChatKey)
		}
	}
	slices.Sort(v.Funded.Keys)
	v.Funded.Keys = slices.Compact(v.Funded.Keys)
	return v, nil
}
