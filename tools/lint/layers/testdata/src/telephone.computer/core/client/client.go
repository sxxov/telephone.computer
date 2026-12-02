package client

import (
	"connectrpc.com/connect"
	. "connectrpc.com/connect"
)

var (
	options = []connect.ClientOption{
		connect.WithProtoJSON(),
		connect.WithCodec(nil), // want `connect.WithCodec is for the generated …server packages alone`
	}
	dotted = WithCodec(nil) // want `connect.WithCodec is for the generated …server packages alone`
)
