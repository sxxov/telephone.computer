package store

import (
	"context"

	"google.golang.org/protobuf/proto"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// ReadHeldState is the server's state the device last read (server_state), and its ETag: an empty state and "" before
// the first read.
func ReadHeldState(ctx context.Context, q *coredb.Queries) (*apiv1.GetStateResponse, string, error) {
	held, err := q.ReadServerState(ctx)
	if err != nil || len(held) == 0 {
		return &apiv1.GetStateResponse{}, "", err
	}
	state := &apiv1.GetStateResponse{}
	return state, held[0].Etag, proto.Unmarshal(held[0].State, state)
}
