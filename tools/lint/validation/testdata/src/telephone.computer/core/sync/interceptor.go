package sync

import "connectrpc.com/validate"

// Interceptor runs protovalidate behind the boundary that already did.
func Interceptor() any {
	return validate.NewInterceptor() // want `validates outside a boundary`
}
