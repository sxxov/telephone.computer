package api

import (
	"testing"

	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

// A test mounts the service as production does.
func TestMux(t *testing.T) {
	var svc apiv1connect.StateServiceHandler
	_, _ = apiv1connect.NewStateServiceHandler(svc) // want `apiv1connect.NewStateServiceHandler is for the generated …server packages alone`
}
