// Command codegen is our protoc plugin, run by buf generate. Its lang option picks the output:
//   - go: the core API's dispatcher, and Go's side of its observed responses, beside the core's protoc-gen-go types;
//   - go-stored: each enum's stored names (Value and Scan), beside its protoc-gen-go types;
//   - go-bounds: each length, count and range a message's protovalidate rules state, as a constant beside its type;
//   - go-plan: each Plan's facts, beside its protobuf enum;
//   - go-server: the server's handler interfaces, whose requests, and replies whose response holds content, are plain
//     structs with content in sensitive types, and the codecs their handlers install, whose errors quote no request;
//   - go-linked: one package that imports every generated package, for the tools that read their descriptors;
//   - sql: each enum's CHECK, for the migrations of the database that stores it;
//   - swift and kotlin: the apps' idiomatic types, client and fake, with no protobuf runtime.
//
// It supports exactly the shapes schema/ uses and fails, naming the field, on anything else.
package main

import (
	"embed"
	"flag"
	"fmt"
	"strings"

	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/types/pluginpb"

	"telephone.computer/tools/internal/scope"
)

func main() {
	var flags flag.FlagSet
	lang := flags.String("lang", "", "go, go-stored, go-bounds, go-plan, go-server, go-linked, sql, swift or kotlin")
	pkg := flags.String("package", "", "kotlin: the package of the generated code")
	prefix := flags.String("go_package_prefix", "", "go-server and go-linked: the import path of the output directory")
	protogen.Options{ParamFunc: flags.Set}.Run(func(gen *protogen.Plugin) error {
		gen.SupportedFeatures = uint64(pluginpb.CodeGeneratorResponse_FEATURE_PROTO3_OPTIONAL)
		files := listGenerated(gen)
		switch *lang {
		case "go":
			return generateGolang(gen, files)
		case "go-stored":
			generateStoredNames(gen, files)
			return nil
		case "go-bounds":
			writeGoBounds(gen, files)
			return nil
		case "go-plan":
			return writeGoPlan(gen, files)
		case "go-server":
			return writeGoserver(gen, files, *prefix)
		case "go-linked":
			return writeGoLinked(gen, files, *prefix)
		case "sql":
			return generateSQLChecks(gen, files)
		case "swift":
			return emit(gen, files, swift{})
		case "kotlin":
			return emit(gen, files, kotlin{pkg: *pkg})
		}
		return fmt.Errorf("codegen: unknown lang %q", *lang)
	})
}

// listGenerated returns the files buf asked for, in request order.
func listGenerated(gen *protogen.Plugin) []*protogen.File {
	var files []*protogen.File
	for _, f := range gen.Files {
		if f.Generate {
			files = append(files, f)
		}
	}
	return files
}

// language is one app language's emitter.
type language interface {
	generateFile(api *api, f *protogen.File) (name, body string, err error)
	generateClient(api *api) (name, body string)
	listRuntime() map[string]string // the files every output shares, by name
}

// emit writes one app-language file per schema file, the client and fake, and the runtime they share.
func emit(gen *protogen.Plugin, files []*protogen.File, lang language) error {
	api, err := buildAPI(files)
	if err != nil {
		return err
	}
	seen := map[string]string{}
	for _, f := range files {
		name, body, err := lang.generateFile(api, f)
		if err != nil {
			return err
		}
		if other, ok := seen[name]; ok {
			return fmt.Errorf("%s and %s both generate %s: rename one", f.Desc.Path(), other, name)
		}
		seen[name] = f.Desc.Path()
		writeFile(gen, name, body)
	}
	name, body := lang.generateClient(api)
	writeFile(gen, name, body)
	for name, body := range lang.listRuntime() {
		writeFile(gen, name, body)
	}
	return nil
}

func writeFile(gen *protogen.Plugin, name, body string) {
	g := gen.NewGeneratedFile(name, "")
	_, _ = g.Write([]byte(strings.TrimLeft(body, "\n")))
}

//go:embed runtime
var runtimes embed.FS

// readRuntimeFile returns one of the hand-written runtime files that every app-language output shares, headed as
// generated.
func readRuntimeFile(name string) string {
	b, err := runtimes.ReadFile("runtime/" + name)
	if err != nil {
		panic(err) // embedded at build time, so a missing name is a bug in this plugin
	}
	return formatHeader("//") + "\n" + string(b)
}

var (
	goContext = protogen.GoImportPath("context")
	goErrors  = protogen.GoImportPath("errors")
	goFmt     = protogen.GoImportPath("fmt")
	goProto   = protogen.GoImportPath("google.golang.org/protobuf/proto")
)

var goTime = protogen.GoImportPath("time")

var goSlices = protogen.GoImportPath("slices")

var goIter = protogen.GoImportPath("iter")

var goMaps = protogen.GoImportPath("maps")

var goConnect = protogen.GoImportPath(scope.Connect)

var goProtoJSON = protogen.GoImportPath("google.golang.org/protobuf/encoding/protojson")

var goSensitive = protogen.GoImportPath(scope.Sensitive)
