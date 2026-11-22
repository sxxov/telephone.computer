package sensitive

import (
	"go/ast"
	"go/types"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/privacy"
	"telephone.computer/tools/internal/protomessage"
)

// binaryMarshal reports whether fn serializes a message to bytes. The sink checks the bytes that leave.
func binaryMarshal(fn *types.Func) bool {
	switch names.Full(fn) {
	case "google.golang.org/protobuf/proto.Marshal",
		"(google.golang.org/protobuf/proto.MarshalOptions).Marshal",
		"(google.golang.org/protobuf/proto.MarshalOptions).MarshalAppend":
		return true
	}
	return false
}

// marshaled is what a binary writer puts in its byte result. Any may carry a message of any sensitivity.
func (f *flow) marshaled(call *ast.CallExpr) mark {
	message := call.Args[len(call.Args)-1]
	t := f.pass.TypesInfo.TypeOf(message)
	if tuple, ok := t.(*types.Tuple); ok {
		t = tuple.At(tuple.Len() - 1).Type()
	}
	md := protomessage.Descriptor(names.Named(t))
	var m mark
	if protomessage.Opaque(t) || typeName(t) == "google.golang.org/protobuf/types/known/anypb.Any" ||
		md != nil && privacy.Holds(md) != nil {
		m = revealed
	}
	for _, arg := range call.Args {
		m |= f.walked(arg)
	}
	return m
}
