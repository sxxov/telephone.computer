// Package content reports hand-written code that handles the content fields of a server API or core API message, which
// hold raw content such as message text, media or a prompt, and their secret fields, which hold a credential. Which
// fields are which is tools/internal/privacy's decision, the one codegen makes too: content declares
// SENSITIVITY_CONTENT, or is text that declares nothing; a secret declares SENSITIVITY_SECRET, or a level this build
// does not know (privacy.Withheld is either).
//
// In the server and the shared module, code may not use a content field or its getter at all: a request's content
// reaches a handler only as a shared/sensitive value, through the generated handlers, and a response carries none. Nor
// may it use a secret field, but in the packages that issue or check one (scope.SecretFields), which issue one in a
// response. Anywhere in product code, code may not pass a content or secret field, or a message that holds one, to
// fmt, log, errors, zerolog or mautrix's exzerolog, Sentry (scope.Sinks) or panic, anywhere in an argument (in a sum, a
// conversion, a literal, another call or its receiver, or what a function literal called in place returns) or through
// a local variable assigned one; nor call such a message's String(), which prints every field, nor write it out whole
// with protojson's or prototext's Format or Marshal or with encoding/json, which do too. A message whose type the code
// does not name, such as a proto.Message or a type parameter only messages satisfy, may hold either: it is judged as
// such a message, and only core/replay, which scrubs what it writes out, may write one (RFC §7.4). A fact (a bool or
// a number, such as a length or a comparison) may be passed. The core may read and
// write its own requests' content and secrets. Generated code and tests are not judged; nor is a hand-written value
// that wraps a message, nor a field that reaches a sink through a function's parameter or a struct's field.
//
// The fields come from the generated descriptors this analyzer links through shared/gen/api/all and
// core/api/gen/core/all, which codegen writes to import every package of the server API and of the core API, matched to
// their Go types by the protobuf runtime: nothing here repeats the schema, and a new package is linked when it is
// generated.
package content

import (
	"go/ast"
	"go/token"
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
	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/privacy"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports hand-written code that handles the content or secret fields of a server API or core API message.
var Analyzer = &analysis.Analyzer{
	Name: "content",
	Doc: "reports code that reads the content or secret fields of a server API or core API message, or prints or " +
		"writes out a message that holds one",
	Run:      run,
	Requires: []*analysis.Analyzer{given.Analyzer},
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

// members indexes each content or secret field of the linked messages by the Go names protoc-gen-go gives it, which
// protogen derives from the descriptors: "import/path.Message.Field" for its struct field, "import/path.Message.GetField"
// for its getter, and "import/path.Message_Field.Field" for a oneof member's field in its wrapper type.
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
				if !privacy.Withheld(f.Desc) {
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
	carry    map[protoreflect.FullName]protoreflect.FieldDescriptor
	strict   bool // in the server or the shared module: any use of a content field is reported, and of a secret field
	reader   bool // in a package that issues or checks a secret field's credential (scope.SecretFields): it may use one
	// replay is set in core/replay (scope.Replay), which writes the protocol libraries' messages out to scrub them and
	// never ships in a release build: its writes of an opaque message are not reported, but its sinks are.
	replay bool
	// walk follows a local variable back to what it is given (local, in held.go).
	walk given.Walk
}

// field names fd as the reports do: a content field, or a secret field.
func field(fd protoreflect.FieldDescriptor) string {
	if privacy.Secret(fd) {
		return "secret field " + string(fd.FullName())
	}
	return "content field " + string(fd.FullName())
}

// refused reports whether code here may not use fd at all: in the server and the shared module, content anywhere, and
// a secret outside its readers.
func (c *checker) refused(fd protoreflect.FieldDescriptor) bool {
	return c.strict && (!c.reader || !privacy.Secret(fd))
}

// reportUse reports a use of fd that refused refuses.
func (c *checker) reportUse(pos token.Pos, fd protoreflect.FieldDescriptor) {
	if privacy.Secret(fd) {
		c.pass.Reportf(pos, "uses %s: here a secret is a sensitive.Secret, which the generated handlers make, and only "+
			"the packages that issue or check one (scope.SecretFields) use the field", field(fd))
		return
	}
	c.pass.Reportf(pos, "uses %s: here content is a shared/sensitive value, which the generated handlers make", field(fd))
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
		carry:    map[protoreflect.FullName]protoreflect.FieldDescriptor{},
		strict:   scope.Under(pass.Pkg.Path(), scope.Root+"/server", scope.Root+"/shared"),
		reader:   scope.Under(pass.Pkg.Path(), scope.SecretFields...),
		replay:   scope.Under(pass.Pkg.Path(), scope.Replay),
	}
	c.walk = given.Walk{Index: pass.ResultOf[given.Analyzer].(*given.Index), Follow: c.through, Leaf: c.plain, Open: true}
	var files []*ast.File
	for _, file := range pass.Files {
		if !scope.GeneratedFile(pass, file) && !scope.TestFile(pass, file) {
			files = append(files, file)
		}
	}
	for _, file := range files {
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.SelectorExpr:
				if fd := c.selected(node); fd != nil && c.refused(fd) {
					c.reportUse(node.Sel.Pos(), fd)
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
	if named == nil {
		return nil
	}
	return c.messages[names.Full(named.Obj())]
}

// carries returns a content or secret field a message holds, itself or in a message it holds (privacy.Holds), or nil.
func (c *checker) carries(md protoreflect.MessageDescriptor) protoreflect.FieldDescriptor {
	found, ok := c.carry[md.FullName()]
	if !ok {
		found = privacy.Holds(md)
		c.carry[md.FullName()] = found
	}
	return found
}

// carriesType returns a content or secret field a value of type t holds: a message, or a pointer, slice, array, map or
// channel of one (scope.Elements), or nil. A hand-written type that holds a message is not looked into.
func (c *checker) carriesType(t types.Type) protoreflect.FieldDescriptor {
	for _, held := range scope.Elements(t) {
		if named, ok := held.(*types.Named); ok {
			if md := c.message(named); md != nil {
				if found := c.carries(md); found != nil {
					return found
				}
			}
		}
	}
	return nil
}

// member is the content or secret field that the member called name of the generated type named is, or nil.
func (c *checker) member(named *types.Named, name string) protoreflect.FieldDescriptor {
	if named == nil {
		return nil
	}
	return c.members[names.Full(named.Obj())+"."+name]
}

// selected is the content or secret field a selector reads, as a field or through its getter, or nil.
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
			st, ok := names.Named(owner).Underlying().(*types.Struct)
			if !ok {
				return nil
			}
			owner = st.Field(i).Type()
		}
		return c.member(names.Named(owner), sel.Sel.Name)
	case types.MethodVal, types.MethodExpr:
		return c.member(names.Named(selection.Recv()), selection.Obj().Name())
	}
	return nil
}

// checkLiteral reports, in the server and the shared module, a content field set in a message literal, and a secret
// field outside its readers.
func (c *checker) checkLiteral(lit *ast.CompositeLit) {
	named := names.Named(c.pass.TypesInfo.TypeOf(lit))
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
		if fd := c.member(named, key.Name); fd != nil && c.refused(fd) {
			c.reportUse(key.Pos(), fd)
		}
	}
}

// checkCall reports a String() of a message that holds content or a secret, such a message passed to a writer, and a
// content or secret field or such a message passed to a sink: anywhere in an argument, or through a local variable.
func (c *checker) checkCall(call *ast.CallExpr) {
	if sel, ok := call.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "String" && len(call.Args) == 0 {
		if recv := c.pass.TypesInfo.TypeOf(sel.X); recv != nil {
			if found := c.carriesType(recv); found != nil {
				c.pass.Reportf(sel.Sel.Pos(), "String() prints every field, %s among them", field(found))
			}
		}
	}
	if fn, ok := typeutil.Callee(c.pass.TypesInfo, call).(*types.Func); ok && writers[fn.FullName()] {
		for _, arg := range call.Args {
			c.held(arg, func(at ast.Expr, fd protoreflect.FieldDescriptor, whole bool) {
				switch {
				case whole && fd == nil && !c.replay:
					c.pass.Reportf(at.Pos(), "%s writes every field of a message whose type does not say whether it "+
						"holds content or a secret", fn.FullName())
				case whole && fd != nil:
					c.pass.Reportf(at.Pos(), "%s writes every field, %s among them", fn.FullName(), field(fd))
				}
			})
		}
	}
	sink := scope.Sink(c.pass.TypesInfo, call)
	if sink == "" {
		return
	}
	for _, arg := range call.Args {
		c.held(arg, func(at ast.Expr, fd protoreflect.FieldDescriptor, whole bool) {
			switch sel, read := at.(*ast.SelectorExpr); {
			case whole && fd == nil:
				c.pass.Reportf(at.Pos(), "passes a message of type %s to %s, which prints every field, and its type "+
					"does not say whether one holds content or a secret", opaqueIn(c.pass.TypesInfo.TypeOf(at)), sink)
			case whole:
				c.pass.Reportf(at.Pos(), "passes a message holding %s to %s, which prints every field", field(fd), sink)
			case read && !c.refused(fd): // where the read itself is refused, it is reported once, as a use
				c.pass.Reportf(sel.Sel.Pos(), "passes %s to %s", field(fd), sink)
			case !read:
				c.pass.Reportf(at.Pos(), "passes %s to %s, through %s", field(fd), sink, at.(*ast.Ident).Name)
			}
		})
	}
}
