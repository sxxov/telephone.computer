package reply

import (
	"context"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
)

// Ask refuses every call as Unimplemented. An Ask's options leave the server only once its own check over what the
// answer showed passes (RFC §7.5, "Space memories"), and that check has no caller yet, so no Ask answers.
func (s *Service) Ask(context.Context, apiv1server.AskRequest) (apiv1server.AskResponse, error) {
	return apiv1server.AskResponse{}, api.RefuseUnserved()
}
