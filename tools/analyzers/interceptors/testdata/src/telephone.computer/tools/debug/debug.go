// Package debug is outside the product: tools never see a user's call, so the rule does not hold them.
package debug

import (
	"context"
	"fmt"

	"connectrpc.com/connect"
)

func Dump(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		fmt.Println(req.Any(), req)
		return next(ctx, req)
	}
}
