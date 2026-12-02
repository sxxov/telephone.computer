// Package debug is outside the product: tools never hold a user's content, so the rule does not judge them.
package debug

import (
	"fmt"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

func Dump(r *fixturev1.EchoRequest) string { return fmt.Sprint(r, r.GetText()) }
