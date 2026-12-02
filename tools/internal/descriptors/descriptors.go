// Package descriptors matches Go types to protobuf message descriptors for the analyzers.
package descriptors

import (
	"go/types"
	"reflect"
	"sync"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	_ "telephone.computer/core/api/gen/core/all"
	_ "telephone.computer/tools/internal/descriptors/gen/api/all"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/privacy"
)

var messages = sync.OnceValue(func() map[string]protoreflect.MessageDescriptor {
	index := map[string]protoreflect.MessageDescriptor{}
	protoregistry.GlobalTypes.RangeMessages(func(mt protoreflect.MessageType) bool {
		if !privacy.IsCarrier(mt.Descriptor()) {
			t := reflect.TypeOf(mt.Zero().Interface())
			if t.Kind() == reflect.Pointer {
				t = t.Elem()
			}
			index[t.PkgPath()+"."+t.Name()] = mt.Descriptor()
		}
		return true
	})
	return index
})

// FindDescriptor returns the linked descriptor for named, leaving carriers to the field that declares their
// sensitivity.
func FindDescriptor(named *types.Named) protoreflect.MessageDescriptor {
	if named == nil {
		return nil
	}
	return messages()[names.FormatFull(named.Obj())]
}

// IsOpaque reports whether t is an interface or type parameter whose ProtoReflect method requires a message.
func IsOpaque(t types.Type) bool {
	if t == nil || !types.IsInterface(t) {
		return false
	}
	method, _, _ := types.LookupFieldOrMethod(t, false, nil, "ProtoReflect")
	fn, ok := method.(*types.Func)
	if !ok || fn.Signature().Results().Len() != 1 {
		return false
	}
	named := names.FindNamed(fn.Signature().Results().At(0).Type())
	return named != nil && names.FormatFull(named.Obj()) == "google.golang.org/protobuf/reflect/protoreflect.Message"
}
