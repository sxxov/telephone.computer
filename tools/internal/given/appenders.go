package given

// Appenders are the functions whose first result extends their first argument, as append's does: they write the
// result's bytes into that argument's array when it has room, whether or not the result is kept, so the argument holds
// what the result holds. The result is what an analyzer judges, as a marshal's is by what it encodes.
var Appenders = []string{"(google.golang.org/protobuf/proto.MarshalOptions).MarshalAppend"}
