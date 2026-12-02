package apiv1connect

import "connectrpc.com/connect"

// A hand-written file in a generated connect package is held to the rule.
var extra = connect.NewUnaryHandler[int, int] // want `connect.NewUnaryHandler is for the generated …connect packages alone`
