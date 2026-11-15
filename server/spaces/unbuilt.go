package spaces

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// errUnbuilt answers the calls of SpaceService the schema names that the server does not serve yet.
var errUnbuilt = errors.New("this call is not served yet")

// Update is not served yet.
func (s *Service) Update(context.Context, apiv1server.SpaceServiceUpdateRequest) (*apiv1.SpaceServiceUpdateResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// Invite is not served yet.
func (s *Service) Invite(context.Context, apiv1server.SpaceServiceInviteRequest) (*apiv1.SpaceServiceInviteResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// RevokeInvite is not served yet.
func (s *Service) RevokeInvite(context.Context, apiv1server.RevokeInviteRequest) (*apiv1.RevokeInviteResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// CreateLink is not served yet.
func (s *Service) CreateLink(context.Context, apiv1server.CreateLinkRequest) (*apiv1.CreateLinkResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// RevokeLink is not served yet.
func (s *Service) RevokeLink(context.Context, apiv1server.RevokeLinkRequest) (*apiv1.RevokeLinkResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// Join is not served yet.
func (s *Service) Join(context.Context, apiv1server.SpaceServiceJoinRequest) (*apiv1.SpaceServiceJoinResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// RequestToJoin is not served yet.
func (s *Service) RequestToJoin(context.Context, apiv1server.SpaceServiceRequestToJoinRequest) (*apiv1.SpaceServiceRequestToJoinResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// AcceptJoinRequest is not served yet.
func (s *Service) AcceptJoinRequest(context.Context, apiv1server.AcceptJoinRequestRequest) (*apiv1.AcceptJoinRequestResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// DeclineJoinRequest is not served yet.
func (s *Service) DeclineJoinRequest(context.Context, apiv1server.DeclineJoinRequestRequest) (*apiv1.DeclineJoinRequestResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// Leave is not served yet.
func (s *Service) Leave(context.Context, apiv1server.LeaveRequest) (*apiv1.LeaveResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// RemoveMember is not served yet.
func (s *Service) RemoveMember(context.Context, apiv1server.RemoveMemberRequest) (*apiv1.RemoveMemberResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// SetRole is not served yet.
func (s *Service) SetRole(context.Context, apiv1server.SetRoleRequest) (*apiv1.SetRoleResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// TransferOwnership is not served yet.
func (s *Service) TransferOwnership(context.Context, apiv1server.TransferOwnershipRequest) (*apiv1.TransferOwnershipResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// Delete is not served yet.
func (s *Service) Delete(context.Context, apiv1server.SpaceServiceDeleteRequest) (*apiv1.SpaceServiceDeleteResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// Usage is not served yet.
func (s *Service) Usage(context.Context, apiv1server.UsageRequest) (*apiv1.UsageResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// PauseHistory is not served yet.
func (s *Service) PauseHistory(context.Context, apiv1server.PauseHistoryRequest) (*apiv1.PauseHistoryResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// ResumeHistory is not served yet.
func (s *Service) ResumeHistory(context.Context, apiv1server.ResumeHistoryRequest) (*apiv1.ResumeHistoryResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}

// ContinueHistory is not served yet.
func (s *Service) ContinueHistory(context.Context, apiv1server.ContinueHistoryRequest) (*apiv1.ContinueHistoryResponse, error) {
	return nil, connect.NewError(connect.CodeUnimplemented, errUnbuilt)
}
