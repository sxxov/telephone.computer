package authz

import (
	"context"
	"database/sql"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Spaces returns what user sees of the Spaces they are a member of, oldest first, reading through tx: each Space with
// every member and the user's role, the chats the user assigned to it one by one, their Select All, and its paid
// period while it is paid for now. It decides nothing: a member sees their Spaces' members, and their own assignments
// alone.
func Spaces(ctx context.Context, tx *sql.Tx, user string) ([]*apiv1.Space, error) {
	q := controldb.New(tx)
	rows, err := q.UserSpaces(ctx, controldb.UserSpacesParams{UserID: user, Now: time.Now().UnixMilli()})
	if err != nil {
		return nil, err
	}
	members, err := q.UserSpaceMembers(ctx, user)
	if err != nil {
		return nil, err
	}
	assigned, err := q.UserAssignments(ctx, user)
	if err != nil {
		return nil, err
	}
	spaces := make([]*apiv1.Space, 0, len(rows))
	byID := make(map[string]*apiv1.Space, len(rows))
	for _, row := range rows {
		s := &apiv1.Space{Id: row.ID, Name: row.Name, Plan: row.Plan, Role: row.Role, SelectAll: row.SelectAllSince > 0}
		if row.Paid {
			s.Entitlement = &apiv1.Entitlement{}
			if row.Until.Valid {
				s.Entitlement.Until = timestamppb.New(time.UnixMilli(row.Until.Int64))
			}
		}
		spaces = append(spaces, s)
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
	return spaces, nil
}
