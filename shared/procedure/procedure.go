// Package procedure reads what the schema says of the server API's procedures, by the names Connect gives them
// ("/api.v1.AuthService/SignIn"): every one there is (ListAll), and which need no session (api.v1.session_free). The
// server's session gate and the core's client both ask it, and so do the tests that walk the API, so none keeps a
// list of its own.
package procedure

import (
	"maps"
	"slices"
	"sync"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Procedure is one method of a service of the API: the name Connect serves it at, and its descriptor.
type Procedure struct {
	Name   string
	Method protoreflect.MethodDescriptor
}

// ListAll returns every method of every service of the API, as the generated package registers them, each named as
// Connect serves it.
func ListAll() []Procedure { return slices.Clone(all()) }

// IsSessionFree reports whether the procedure named needs no session: its method sets api.v1.session_free. Any other
// name, one the API does not define among them, needs one.
func IsSessionFree(name string) bool { return sessionFree()[name] }

// ListSessionless lists the name of every procedure that needs no session (IsSessionFree), in order.
func ListSessionless() []string { return slices.Sorted(maps.Keys(sessionFree())) }

// all is ListAll's list, read once from the descriptors of the API's protobuf package.
var all = sync.OnceValue(func() []Procedure {
	var out []Procedure
	protoregistry.GlobalFiles.RangeFilesByPackage(apiv1.File_api_v1_options_proto.Package(),
		func(file protoreflect.FileDescriptor) bool {
			services := file.Services()
			for i := range services.Len() {
				methods := services.Get(i).Methods()
				for j := range methods.Len() {
					method := methods.Get(j)
					out = append(out, Procedure{Name: "/" + string(method.Parent().FullName()) + "/" +
						string(method.Name()), Method: method})
				}
			}
			return true
		})
	return out
})

// sessionFree is the name of each procedure whose method sets api.v1.session_free.
var sessionFree = sync.OnceValue(func() map[string]bool {
	free := map[string]bool{}
	for _, p := range all() {
		if proto.GetExtension(p.Method.Options(), apiv1.E_SessionFree).(bool) {
			free[p.Name] = true
		}
	}
	return free
})
