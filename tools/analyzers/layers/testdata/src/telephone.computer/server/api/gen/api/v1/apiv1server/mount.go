package apiv1server

import "connectrpc.com/connect"

// A hand-written file in a generated server package is held to the rule.
var latin1 = connect.WithCodec(nil) // want `connect.WithCodec is for the generated …server packages alone`
