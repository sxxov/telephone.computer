// Package debug is outside the product: tools never hold a user's content, so the rule does not judge them.
package debug

import (
	"fmt"

	fixturev1 "telephone.computer/shared/gen/api/fixture/v1"
)

func Dump(n *fixturev1.Note) string { return fmt.Sprint(n, n.GetText()) }
