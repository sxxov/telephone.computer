package content

import (
	"go/types"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// opaque reports whether a value of type t is a message whose type the code does not name: an interface or a type
// parameter that only messages satisfy, since it asks for ProtoReflect, as proto.Message does.
func opaque(t types.Type) bool {
	if t == nil || !types.IsInterface(t) {
		return false
	}
	method, _, _ := types.LookupFieldOrMethod(t, false, nil, "ProtoReflect")
	fn, ok := method.(*types.Func)
	if !ok {
		return false
	}
	results := fn.Signature().Results()
	if results.Len() != 1 {
		return false
	}
	named := names.Named(results.At(0).Type())
	return named != nil && names.Full(named.Obj()) == "google.golang.org/protobuf/reflect/protoreflect.Message"
}

// opaqueIn is the type of an opaque message a value of type t holds: t itself, or what a pointer, slice, array, map or
// channel of one holds (scope.Elements), or nil.
func opaqueIn(t types.Type) types.Type {
	for _, held := range scope.Elements(t) {
		if opaque(held) {
			return held
		}
	}
	return nil
}
