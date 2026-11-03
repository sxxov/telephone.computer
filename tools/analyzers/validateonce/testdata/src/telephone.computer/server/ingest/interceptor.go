package ingest

import "connectrpc.com/validate"

// Interceptor validates requests a second time, behind the boundary that already did.
func Interceptor() any {
	return validate.NewInterceptor() // want `protovalidate runs once, at the boundary`
}
