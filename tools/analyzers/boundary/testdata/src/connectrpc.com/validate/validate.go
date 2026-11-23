// Package validate stands in for connectrpc.com/validate, Connect's interceptor that runs protovalidate.
package validate

type Interceptor struct{}

func NewInterceptor() *Interceptor { return &Interceptor{} }
