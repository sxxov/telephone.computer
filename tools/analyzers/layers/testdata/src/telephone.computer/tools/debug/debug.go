// Package debug is a tool, which may mount a service any way it likes: tools never ship.
package debug

import (
	"connectrpc.com/connect"

	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

var (
	mount  = apiv1connect.NewStateServiceHandler
	codec  = connect.WithCodec(nil)
	direct = connect.NewUnaryHandler[int, int]
)
