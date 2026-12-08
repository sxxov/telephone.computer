package layout

import (
	"fmt"
	"go/ast"
	"go/token"
	"go/types"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"

	"golang.org/x/tools/go/packages"
	"google.golang.org/protobuf/types/descriptorpb"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/protoset"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/served"
	"telephone.computer/tools/internal/workspace"
)

// mountOptions are lint.yml's settings for the rule mounts: the generated packages whose functions mount a service,
// the server API's handlers and the core's dispatcher.
type mountOptions struct {
	Handlers   scope.Package `yaml:"handlers"`
	Dispatcher scope.Package `yaml:"dispatcher"`
}

var mountSettings = scope.ReadSettings[mountOptions](scope.Lint.Layout, "mounts")

// A mounter is a generated object that mounts a service wherever product code uses it: its package's import path and
// its name, and whether it is a struct type of which only a composite literal mounts, as a signature or a field may
// name the type too.
type mounter struct {
	path, name string
	literal    bool
}

func (m mounter) String() string {
	if m.literal {
		return scope.ShortenPath(m.path) + "." + m.name + "{}"
	}
	return scope.ShortenPath(m.path) + "." + m.name
}

// listMounters returns what mounts a service of the schema package pkg, and false for a package no rule here knows. A
// server API service mounts through its handler's constructor, which tools/lint/layers lets only api.Mount call. The
// core serves its services through one literal of the dispatcher's Services, a field per service, which Call and
// Subscribe dispatch to; the platform host is the app's, and the core binds it through its client.
func listMounters(pkg string, service *descriptorpb.ServiceDescriptorProto) ([]mounter, bool) {
	name := service.GetName()
	switch pkg {
	case "api.v1":
		return []mounter{{path: string(mountSettings.Handlers), name: served.FormatHandlerConstructor(name)}}, true
	case "core.v1":
		if name == scope.HostService {
			return []mounter{{path: string(mountSettings.Dispatcher), name: served.FormatHostConstructor(name)}}, true
		}
		return []mounter{{path: string(mountSettings.Dispatcher), name: served.ServicesType, literal: true}}, true
	}
	return nil, false
}

// A mountSite is where product code uses a mounter: its position, and for a literal the fields it sets, all of them
// when it names none.
type mountSite struct {
	pos    string
	fields []string
	all    bool
}

// findMountSites returns where product code uses each mounter, resolved by its type information, so that a local
// that shadows an import mounts nothing and a dot import mounts as a named one does: each reference to a mounting
// function, and each composite literal of a mounting type, in a package that is neither test support nor generated
// (tests are not loaded), which is where the mounter's package defines it. A stand-in that serves one service, or
// binds the host, for its tests mounts nothing the product serves. Each build compiles its own files, as a file under
// a build tag or for one system is in one build alone, so the sites are those of every build, once each where builds
// share a file. root is the folder positions are written from.
func findMountSites(root string, builds ...[]*packages.Package) map[mounter][]mountSite {
	sites := map[mounter][]mountSite{}
	seen := map[mounter]map[string]bool{}
	add := func(m mounter, site mountSite) {
		if seen[m] == nil {
			seen[m] = map[string]bool{}
		}
		if !seen[m][site.pos] {
			seen[m][site.pos] = true
			sites[m] = append(sites[m], site)
		}
	}
	for _, pkg := range slices.Concat(builds...) {
		if scope.IsGenerated(pkg.PkgPath) || scope.IsUnder(pkg.PkgPath, scope.Harness...) {
			continue
		}
		formatPos := func(pos token.Pos) string {
			p := pkg.Fset.Position(pos)
			rel, err := filepath.Rel(root, p.Filename)
			if err != nil {
				rel = p.Filename
			}
			return filepath.ToSlash(rel) + ":" + strconv.Itoa(p.Line) + ":" + strconv.Itoa(p.Column)
		}
		for _, file := range pkg.Syntax {
			ast.Inspect(file, func(n ast.Node) bool {
				switch n := n.(type) {
				case *ast.Ident:
					if fn, ok := pkg.TypesInfo.Uses[n].(*types.Func); ok && fn.Pkg() != nil && fn.Signature().Recv() == nil {
						m := mounter{path: fn.Pkg().Path(), name: fn.Name()}
						add(m, mountSite{pos: formatPos(n.Pos())})
					}
				case *ast.CompositeLit:
					if named, ok := types.Unalias(pkg.TypesInfo.TypeOf(n)).(*types.Named); ok && named.Obj().Pkg() != nil {
						m := mounter{path: named.Obj().Pkg().Path(), name: named.Obj().Name(), literal: true}
						add(m, readLiteralFields(n, formatPos(n.Pos())))
					}
				}
				return true
			})
		}
	}
	return sites
}

// readLiteralFields returns the site of lit, at pos, with the fields it sets by name; a literal that names none sets
// every field, or none when it has no elements.
func readLiteralFields(lit *ast.CompositeLit, pos string) mountSite {
	site := mountSite{pos: pos}
	for _, elt := range lit.Elts {
		kv, ok := elt.(*ast.KeyValueExpr)
		if !ok {
			return mountSite{pos: pos, all: true}
		}
		if key, ok := kv.Key.(*ast.Ident); ok {
			site.fields = append(site.fields, key.Name)
		}
	}
	return site
}

// findMountProblems returns each service of schema/ in set that is not mounted exactly once by each of its mounters:
// every mount when there are more, or its absence; and each literal that leaves the service's field unset, so that
// it is served by no package, not even its Unimplemented stub by choice. It reads the services from the schema, so a
// service the schema gains is held at once, and one in a package no rule knows fails.
func findMountProblems(
	fsys fs.FS, set []*descriptorpb.FileDescriptorProto, sites map[mounter][]mountSite,
) []findings.Finding {
	var found []findings.Finding
	for _, file := range set {
		source := "schema/" + file.GetName()
		if _, err := fs.Stat(fsys, source); err != nil {
			continue // an input of the build that schema/ does not hold: a dependency, or a test's schema
		}
		for _, service := range file.GetService() {
			mounters, known := listMounters(file.GetPackage(), service)
			if !known {
				found = append(found, findings.Finding{
					Rule: "mounts",
					Pos:  source,
					Message: fmt.Sprintf("no rule says how %s of package %s mounts: add its case to listMounters",
						service.GetName(), file.GetPackage()),
				})
			}
			for _, m := range mounters {
				found = append(found, judgeMounts(service.GetName(), m, source, sites[m])...)
			}
		}
	}
	return found
}

// judgeMounts returns what is wrong with the sites where m mounts service, declared in source.
func judgeMounts(service string, m mounter, source string, at []mountSite) []findings.Finding {
	switch {
	case len(at) == 0:
		return []findings.Finding{{Rule: "mounts", Pos: source,
			Message: fmt.Sprintf("%s is never mounted: mount it once, through %s", service, m)}}
	case len(at) > 1:
		var found []findings.Finding
		for _, site := range at {
			found = append(found, findings.Finding{Rule: "mounts", Pos: site.pos,
				Message: fmt.Sprintf("%s is mounted %d times, through %s: a service mounts once, where its side "+
					"serves all of them", service, len(at), m)})
		}
		return found
	}
	field := served.FormatServicesField(service)
	if site := at[0]; m.literal && !site.all && !slices.Contains(site.fields, field) {
		return []findings.Finding{{Rule: "mounts", Pos: site.pos,
			Message: fmt.Sprintf("%s's field %s is unset in %s, so no package serves it: set it to its package, or "+
				"to Unimplemented%s until one does", service, field, m, service)}}
	}
	return nil
}

func buildSchema(t *testing.T) []*descriptorpb.FileDescriptorProto {
	t.Helper()
	fixture.FindOutside(t, "buf.yaml")
	fixture.FindOutside(t, "buf.lock")
	set, err := protoset.Build(fixture.FindRepositoryRoot(t))
	if err != nil {
		t.Fatalf("%v (the test needs mise's buf on PATH: run it through mise)", err)
	}
	return set.GetFile()
}

// loadTypedPackages loads the packages patterns name from dir, with their syntax and types, failing on one that does
// not load. env is added to the go command's environment.
func loadTypedPackages(t *testing.T, dir string, env []string, patterns ...string) []*packages.Package {
	t.Helper()
	mode := packages.NeedName | packages.NeedFiles | packages.NeedSyntax | packages.NeedTypes | packages.NeedTypesInfo
	pkgs, err := packages.Load(&packages.Config{Mode: mode, Dir: dir, Env: append(os.Environ(), env...)}, patterns...)
	if err != nil {
		t.Fatal(err)
	}
	for _, pkg := range pkgs {
		for _, problem := range pkg.Errors {
			t.Errorf("%s does not load: %v", pkg.PkgPath, problem)
		}
	}
	if t.Failed() {
		t.FailNow()
	}
	return pkgs
}

func TestEveryServiceOfTheSchemaIsMountedOnce(t *testing.T) {
	root := fixture.FindRepositoryRoot(t)
	var patterns []string
	for _, folder := range scope.ProductFolders {
		patterns = append(patterns, "./"+folder+"/...")
	}
	var builds [][]*packages.Package
	for _, build := range workspace.ListBuilds(workspace.Configurations, patterns) {
		builds = append(builds, loadTypedPackages(t, root, build.Env, build.Patterns...))
	}
	sites := findMountSites(root, builds...)
	failOnFindings(t, findMountProblems(os.DirFS(root), buildSchema(t), sites))
}

// generated are the fixtures' generated packages: the server API's handlers, the core's dispatcher with its Services
// and the platform host's client.
var generated = map[string]string{
	scope.ShortenPath(string(mountSettings.Handlers)) + "/handlers.go": "package apiv1server\n" + `
		func NewOnceServiceHandler()  {}
		func NewTwiceServiceHandler() {}
		func NewNeverServiceHandler() {}
		func NewDotServiceHandler()   {}
		const ReadBytesMax = 1`,
	scope.ShortenPath(string(mountSettings.Dispatcher)) + "/dispatch.go": "package corev1\n" + `
		type ReadService interface{ Get() }
		type WriteService interface{ Put() }
		type UnimplementedReadService struct{}
		func (UnimplementedReadService) Get() {}
		type UnimplementedWriteService struct{}
		func (UnimplementedWriteService) Put() {}
		type Services struct {
			Read  ReadService
			Write WriteService
		}
		func New` + scope.HostService + `Client() {}`,
}

func TestAServiceFailsWhenMountedTwiceNeverOrLeftUnset(t *testing.T) {
	t.Parallel()
	method := ` method { name: "Get" input_type: ".t.v1.M" output_type: ".t.v1.M" } }`
	services := `message_type { name: "M" }
		service { name: "OnceService"` + method + `
		service { name: "TwiceService"` + method + `
		service { name: "NeverService"` + method + `
		service { name: "DotService"` + method
	core := `message_type { name: "M" }
		service { name: "ReadService"` + method + `
		service { name: "WriteService"` + method + `
		service { name: "` + scope.HostService + `"` + method
	server := `import "` + string(mountSettings.Handlers) + `"` + "\n"
	corev1 := `import corev1 "` + string(mountSettings.Dispatcher) + `"` + "\n"
	for name, c := range map[string]struct {
		pkg, schema string
		files       map[string]string
		want        []string
	}{
		"the server API": {"api.v1", services, map[string]string{
			"server/services/services.go": "package services\n" + server + `
				var _, _, _ = apiv1server.NewOnceServiceHandler, apiv1server.NewTwiceServiceHandler, apiv1server.NewTwiceServiceHandler`,
			"server/services/services_test.go":    "package services\n" + server + "var _ = apiv1server.NewNeverServiceHandler",
			"server/harness/endpoint/endpoint.go": "package endpoint\n" + server + "var _ = apiv1server.NewNeverServiceHandler",
			// A local that shadows the import calls its own method, which mounts nothing.
			"server/shadow/shadow.go": "package shadow\n" + server + `
				const limit = apiv1server.ReadBytesMax
				type handlers struct{}
				func (handlers) NewNeverServiceHandler() {}
				func serve() {
					apiv1server := handlers{}
					apiv1server.NewNeverServiceHandler()
				}`,
			// A dot import names the handler bare.
			"server/dotted/dotted.go": "package dotted\n" + `import . "` + string(mountSettings.Handlers) + `"
				var _ = NewDotServiceHandler`,
		}, []string{
			"mounts @ schema/t/v1/t.proto: NeverService is never mounted",
			"mounts @ server/services/services.go:4:102: TwiceService is mounted 2 times, through " +
				"server/api/gen/api/v1/apiv1server.NewTwiceServiceHandler",
			"mounts @ server/services/services.go:4:66: TwiceService is mounted 2 times, through " +
				"server/api/gen/api/v1/apiv1server.NewTwiceServiceHandler",
		}},
		"the core API, a field left unset": {"core.v1", core, map[string]string{
			"core/core.go":      "package core\n" + corev1 + "var _ = corev1.Services{Read: corev1.UnimplementedReadService{}}",
			"core/core_test.go": "package core\n" + corev1 + "var _ = corev1.Services{}",
			"core/host/host.go": "package host\n" + corev1 + "var _ = corev1.New" + scope.HostService + "Client",
			"core/harness/app/app.go": "package app\n" + corev1 + `
				var _ = corev1.New` + scope.HostService + `Client
				var _ = corev1.Services{}`,
		}, []string{
			"mounts @ core/core.go:3:9: WriteService's field Write is unset in core/api/gen/core/v1.Services{}, so " +
				"no package serves it",
		}},
		"the core API mounted twice": {"core.v1", core, map[string]string{
			"core/core.go":      "package core\n" + corev1 + "var _ = corev1.Services{corev1.UnimplementedReadService{}, nil}",
			"core/api/api.go":   "package api\n" + corev1 + "var _ *corev1.Services = &corev1.Services{}",
			"core/host/host.go": "package host\n" + corev1 + "var _ = corev1.New" + scope.HostService + "Client",
		}, []string{
			"mounts @ core/api/api.go:3:27: ReadService is mounted 2 times, through core/api/gen/core/v1.Services{}",
			"mounts @ core/api/api.go:3:27: WriteService is mounted 2 times, through core/api/gen/core/v1.Services{}",
			"mounts @ core/core.go:3:9: ReadService is mounted 2 times, through core/api/gen/core/v1.Services{}",
			"mounts @ core/core.go:3:9: WriteService is mounted 2 times, through core/api/gen/core/v1.Services{}",
		}},
		"a package no rule knows": {"elsewhere.v1", services, nil, []string{
			"mounts @ schema/t/v1/t.proto: no rule says how DotService of package elsewhere.v1 mounts",
			"mounts @ schema/t/v1/t.proto: no rule says how NeverService of package elsewhere.v1 mounts",
			"mounts @ schema/t/v1/t.proto: no rule says how OnceService of package elsewhere.v1 mounts",
			"mounts @ schema/t/v1/t.proto: no rule says how TwiceService of package elsewhere.v1 mounts",
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			fixture.Write(t, dir, generated)
			fixture.Write(t, dir, c.files)
			fixture.Write(t, dir, map[string]string{"go.mod": "module " + scope.Root + "\n", "schema/t/v1/t.proto": ""})
			pkgs := loadTypedPackages(t, dir, []string{"GOWORK=off", "GOFLAGS=-mod=mod", "GOPROXY=off"}, "./...")
			set := []*descriptorpb.FileDescriptorProto{fixture.BuildProto(t, c.pkg, c.schema, nil)}
			// The packages come twice, as from two builds that share each file: a site counts once.
			got := formatFindings(findMountProblems(os.DirFS(dir), set, findMountSites(dir, pkgs, pkgs)))
			if !slices.Equal(got, c.want) {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}
