package chats

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// unbuilt answers the calls of ChatService the schema names that the Service does not serve yet.
func unbuilt() error { return connect.NewError(connect.CodeUnimplemented, errors.ErrUnsupported) }

// DeleteSource is not served yet.
func (s *Service) DeleteSource(context.Context, apiv1server.DeleteSourceRequest) (*apiv1.DeleteSourceResponse, error) {
	return nil, unbuilt()
}

// Remember is not served yet.
func (s *Service) Remember(context.Context, apiv1server.RememberRequest) (*apiv1.RememberResponse, error) {
	return nil, unbuilt()
}

// ClearMemories is not served yet.
func (s *Service) ClearMemories(context.Context, apiv1server.ClearMemoriesRequest) (*apiv1.ClearMemoriesResponse,
	error,
) {
	return nil, unbuilt()
}
