package api

import "connectrpc.com/validate"

// Validation is the boundary's interceptor: Connect runs protovalidate on every request here, once.
func Validation() *validate.Interceptor {
	return validate.NewInterceptor()
}
