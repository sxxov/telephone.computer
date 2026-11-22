package content

import (
	"go/types"

	"telephone.computer/tools/internal/protomessage"
	"telephone.computer/tools/internal/scope"
)

// opaqueIn is the type of an opaque message a value of type t holds: t itself, or what a pointer, slice, array, map or
// channel of one holds (scope.Elements), or nil.
func opaqueIn(t types.Type) types.Type {
	for _, held := range scope.Elements(t) {
		if protomessage.Opaque(held) {
			return held
		}
	}
	return nil
}
