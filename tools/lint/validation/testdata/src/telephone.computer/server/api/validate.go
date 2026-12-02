package api

import "connectrpc.com/validate"

// Validation is the boundary's interceptor: it is not counted.
func Validation() any { return validate.NewInterceptor() }
