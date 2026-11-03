// Package content reports hand-written code that handles the content fields of a server API or core API message, which
// hold raw content such as message text, media or a prompt. Which fields are content is tools/internal/privacy's
// decision, the one codegen makes too: a field that declares SENSITIVITY_CONTENT, or text that declares nothing.
//
// In the server and the shared module, code may not use a content field or its getter at all: a request's content
// reaches a handler only as a shared/sensitive value, through the generated handlers, and a response carries none.
// Anywhere in product code, code may not pass a content field, or a message that holds one, to fmt, log, log/slog,
// errors, Sentry or panic, nor call such a message's String(), which prints every field, nor write it out whole with
// protojson's or prototext's Format or Marshal or with encoding/json, which do too. The core may read and write its own
// requests' content. Generated code and tests are not judged; nor is a hand-written value that wraps a message.
//
// The fields come from the generated descriptors this analyzer links through shared/gen/api/all and
// core/api/gen/core/all, which codegen writes to import every package of the server API and of the core API, matched to
// their Go types by the protobuf runtime: nothing here repeats the schema, and a new package is linked when it is
// generated.
package content

import (
	"go/ast"
	"go/types"
	"reflect"
	"sync"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"
	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/pluginpb"

	_ "telephone.computer/core/api/gen/core/all" // the core API's messages, so the registry holds their descriptors
	_ "telephone.computer/shared/gen/api/all"    // the server API's messages, likewise
	"telephone.computer/tools/internal/privacy"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports hand-written code that handles the content fields of a server API or core API message.
var Analyzer = &analysis.Analyzer{
	Name: "content",
	Doc: "reports code that reads the content fields of a server API or core API message, or prints or writes out a " +
		"message that holds one",
	Run: run,
}

// messages indexes every linked message by its Go type, "import/path.Name".
var messages = sync.OnceValue(linked)

// linked indexes the messages in the protobuf registry by the Go types the runtime gives them. A carrier is left out:
// the field that holds one declares for it (privacy.Carrier).
func linked() map[string]protoreflect.MessageDescriptor {
	index := map[string]protoreflect.MessageDescriptor{}
	protoregistry.GlobalTypes.RangeMessages(func(mt protoreflect.MessageType) bool {
		if privacy.Carrier(mt.Descriptor()) {
			return true
		}
		t := reflect.TypeOf(mt.Zero().Interface())
		if t.Kind() == reflect.Pointer {
			t = t.Elem()
		}
		index[t.PkgPath()+"."+t.Name()] = mt.Descriptor()
		return true
	})
	return index
}

// members indexes each content field of the linked messages by the Go names protoc-gen-go gives it, which protogen
// derives from the descriptors: "import/path.Message.Field" for its struct field, "import/path.Message.GetField" for
// its getter, and "import/path.Message_Field.Field" for a oneof member's field in its wrapper type.
var members = sync.OnceValues(goMembers)

func goMembers() (map[string]protoreflect.FieldDescriptor, error) {
	req := &pluginpb.CodeGeneratorRequest{}
	added := map[string]bool{}
	var add func(protoreflect.FileDescriptor)
	add = func(file protoreflect.FileDescriptor) { // after its imports, as protogen reads them
		if added[file.Path()] {
			return
		}
		added[file.Path()] = true
		for i := range file.Imports().Len() {
			add(file.Imports().Get(i).FileDescriptor)
		}
		req.ProtoFile = append(req.ProtoFile, protodesc.ToFileDescriptorProto(file))
		req.FileToGenerate = append(req.FileToGenerate, file.Path())
	}
	protoregistry.GlobalFiles.RangeFiles(func(file protoreflect.FileDescriptor) bool {
		add(file)
		return true
	})
	plugin, err := protogen.Options{}.New(req)
	if err != nil {
		return nil, err
	}
	index := map[string]protoreflect.FieldDescriptor{}
	var walk func([]*protogen.Message)
	walk = func(messages []*protogen.Message) {
		for _, m := range messages {
			walk(m.Messages)
			if privacy.Carrier(m.Desc) || m.Desc.IsMapEntry() {
				continue
			}
			for _, f := range m.Fields {
				if !privacy.Content(f.Desc) {
					continue
				}
				owner := goName(m.GoIdent)
				index[owner+"."+f.GoName] = f.Desc
				index[owner+".Get"+f.GoName] = f.Desc // protoc-gen-go's getter, which protogen does not name
				if f.Oneof != nil && !f.Oneof.Desc.IsSynthetic() {
					index[goName(f.GoIdent)+"."+f.GoName] = f.Desc
				}
			}
		}
	}
	for _, file := range plugin.Files {
		walk(file.Messages)
	}
	return index, nil
}

func goName(ident protogen.GoIdent) string { return string(ident.GoImportPath) + "." + ident.GoName }

// sinks are the packages that print or keep what they are given; Sentry's by prefix.
var sinks = map[string]bool{"fmt": true, "log": true, "log/slog": true, "errors": true}

const sentry = "github.com/getsentry/sentry-go"

// writers write a message out whole, every field, as its String() does.
var writers = map[string]bool{
	"google.golang.org/protobuf/encoding/protojson.Format":                         true,
	"google.golang.org/protobuf/encoding/protojson.Marshal":                        true,
	"(google.golang.org/protobuf/encoding/protojson.MarshalOptions).Format":        true,
	"(google.golang.org/protobuf/encoding/protojson.MarshalOptions).Marshal":       true,
	"(google.golang.org/protobuf/encoding/protojson.MarshalOptions).MarshalAppend": true,
	"google.golang.org/protobuf/encoding/prototext.Format":                         true,
	"google.golang.org/protobuf/encoding/prototext.Marshal":                        true,
	"(google.golang.org/protobuf/encoding/prototext.MarshalOptions).Format":        true,
	"(google.golang.org/protobuf/encoding/prototext.MarshalOptions).Marshal":       true,
	"(google.golang.org/protobuf/encoding/prototext.MarshalOptions).MarshalAppend": true,
	"encoding/json.Marshal":           true,
	"encoding/json.MarshalIndent":     true,
	"(*encoding/json.Encoder).Encode": true,
}

type checker struct {
	pass     *analysis.Pass
	messages map[string]protoreflect.MessageDescriptor
	members  map[string]protoreflect.FieldDescriptor
	carry    map[protoreflect.FullName]protoreflect.FullName
	strict   bool // in the server or the shared module: any use of a content field is reported
}

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) {
		return nil, nil
	}
	index, err := members()
	if err != nil {
		return nil, err
	}
	c := &checker{
		pass:     pass,
		messages: messages(),
		members:  index,
		carry:    map[protoreflect.FullName]protoreflect.FullName{},
		strict:   scope.Under(pass.Pkg.Path(), scope.Root+"/server", scope.Root+"/shared"),
	}
	for _, file := range pass.Files {
		if scope.GeneratedFile(pass, file) || scope.TestFile(pass, file) {
			continue
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.SelectorExpr:
				if fd := c.selected(node); fd != nil && c.strict {
					c.pass.Reportf(node.Sel.Pos(), "uses content field %s: here content is a shared/sensitive value, "+
						"which the generated handlers make", fd.FullName())
				}
			case *ast.CompositeLit:
				c.checkLiteral(node)
			case *ast.CallExpr:
				c.checkCall(node)
			}
			return true
		})
	}
	return nil, nil
}

// message is the descriptor of the generated message named, or nil.
func (c *checker) message(named *types.Named) protoreflect.MessageDescriptor {
	if named == nil || named.Obj().Pkg() == nil {
		return nil
	}
	return c.messages[named.Obj().Pkg().Path()+"."+named.Obj().Name()]
}

// carries names a content field a message holds, itself or in a message it holds (privacy.Holds), or "".
func (c *checker) carries(md protoreflect.MessageDescriptor) protoreflect.FullName {
	found, ok := c.carry[md.FullName()]
	if !ok {
		if fd := privacy.Holds(md); fd != nil {
			found = fd.FullName()
		}
		c.carry[md.FullName()] = found
	}
	return found
}

// carriesType names a content field a value of type t holds: a message, or a pointer, slice, array, map or channel of
// one (scope.Elements). A hand-written type that holds a message is not looked into.
func (c *checker) carriesType(t types.Type) protoreflect.FullName {
	for _, held := range scope.Elements(t) {
		if named, ok := held.(*types.Named); ok {
			if md := c.message(named); md != nil {
				if found := c.carries(md); found != "" {
					return found
				}
			}
		}
	}
	return ""
}

// member is the content field that the member called name of the generated type named is, or nil.
func (c *checker) member(named *types.Named, name string) protoreflect.FieldDescriptor {
	if named == nil || named.Obj().Pkg() == nil {
		return nil
	}
	return c.members[named.Obj().Pkg().Path()+"."+named.Obj().Name()+"."+name]
}

func namedOf(t types.Type) *types.Named {
	if ptr, ok := types.Unalias(t).(*types.Pointer); ok {
		t = ptr.Elem()
	}
	named, _ := types.Unalias(t).(*types.Named)
	return named
}

// selected is the content field a selector reads, as a field or through its getter, or nil.
func (c *checker) selected(sel *ast.SelectorExpr) protoreflect.FieldDescriptor {
	selection := c.pass.TypesInfo.Selections[sel]
	if selection == nil {
		return nil
	}
	switch selection.Kind() {
	case types.FieldVal:
		owner := selection.Recv()
		index := selection.Index()
		for _, i := range index[:len(index)-1] { // through embedded fields to the struct that declares it
			st, ok := namedOf(owner).Underlying().(*types.Struct)
			if !ok {
				return nil
			}
			owner = st.Field(i).Type()
		}
		return c.member(namedOf(owner), sel.Sel.Name)
	case types.MethodVal, types.MethodExpr:
		return c.member(namedOf(selection.Recv()), selection.Obj().Name())
	}
	return nil
}

// checkLiteral reports, in the server and the shared module, a content field set in a message literal.
func (c *checker) checkLiteral(lit *ast.CompositeLit) {
	named := namedOf(c.pass.TypesInfo.TypeOf(lit))
	if !c.strict || named == nil {
		return
	}
	for _, elt := range lit.Elts {
		kv, ok := elt.(*ast.KeyValueExpr)
		if !ok {
			continue
		}
		key, ok := kv.Key.(*ast.Ident)
		if !ok {
			continue
		}
		if fd := c.member(named, key.Name); fd != nil {
			c.pass.Reportf(key.Pos(), "uses content field %s: here content is a shared/sensitive value, "+
				"which the generated handlers make", fd.FullName())
		}
	}
}

// checkCall reports a String() of a message that holds content, such a message passed to a writer, and a content field
// or such a message passed to a sink.
func (c *checker) checkCall(call *ast.CallExpr) {
	if sel, ok := call.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "String" && len(call.Args) == 0 {
		if recv := c.pass.TypesInfo.TypeOf(sel.X); recv != nil {
			if found := c.carriesType(recv); found != "" {
				c.pass.Reportf(sel.Sel.Pos(), "String() prints every field, content field %s among them", found)
			}
		}
	}
	if fn, ok := typeutil.Callee(c.pass.TypesInfo, call).(*types.Func); ok && writers[fn.FullName()] {
		for _, arg := range call.Args {
			if found := c.carriesType(c.pass.TypesInfo.TypeOf(arg)); found != "" {
				c.pass.Reportf(arg.Pos(), "%s writes every field, content field %s among them", fn.FullName(), found)
			}
		}
	}
	sink := c.sink(call)
	if sink == "" {
		return
	}
	for _, arg := range call.Args {
		arg = ast.Unparen(arg)
		if found := c.carriesType(c.pass.TypesInfo.TypeOf(arg)); found != "" {
			c.pass.Reportf(arg.Pos(), "passes a message holding content field %s to %s, which prints every field",
				found, sink)
			continue
		}
		if c.strict { // the read itself is reported
			continue
		}
		if inner, ok := arg.(*ast.CallExpr); ok && len(inner.Args) == 0 {
			arg = ast.Unparen(inner.Fun)
		}
		if sel, ok := arg.(*ast.SelectorExpr); ok {
			if fd := c.selected(sel); fd != nil {
				c.pass.Reportf(sel.Sel.Pos(), "passes content field %s to %s", fd.FullName(), sink)
			}
		}
	}
}

// sink names the function a call prints or keeps its arguments through, or "".
func (c *checker) sink(call *ast.CallExpr) string {
	switch fn := typeutil.Callee(c.pass.TypesInfo, call).(type) {
	case *types.Builtin:
		if fn.Name() == "panic" || fn.Name() == "print" || fn.Name() == "println" {
			return fn.Name()
		}
	case *types.Func:
		if pkg := fn.Pkg(); pkg != nil && (sinks[pkg.Path()] || scope.Under(pkg.Path(), sentry)) {
			return fn.FullName()
		}
	}
	return ""
}
