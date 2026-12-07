package layout

import (
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"google.golang.org/protobuf/types/descriptorpb"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/protoset"
	"telephone.computer/tools/internal/scope"
)

// rules are every rule these tests hold, as lint.yml's layout section names them.
var rules = []string{"mounts", "sharedowners", "testsubject"}

// sides are the product modules' folders, whose Go these rules place: the core, the server, and what the two share.
var sides = listSides()

func listSides() []string {
	var folders []string
	for _, product := range scope.Products {
		folders = append(folders, scope.ShortenPath(product))
	}
	return folders
}

// A goFile is one Go file of the tree: its slash-separated path from the repository's root, and its syntax.
type goFile struct {
	path   string
	fset   *token.FileSet
	syntax *ast.File
}

func (f goFile) isTest() bool { return strings.HasSuffix(f.path, "_test.go") }

func (f goFile) formatPos(pos token.Pos) string {
	p := f.fset.Position(pos)
	return f.path + ":" + strconv.Itoa(p.Line) + ":" + strconv.Itoa(p.Column)
}

// readGoFiles parses every Go file under sides in fsys that the go command builds: none in testdata, and none whose
// name, or a folder's on its path, starts with a dot or an underscore.
func readGoFiles(t *testing.T, fsys fs.FS) []goFile {
	t.Helper()
	fset := token.NewFileSet()
	var files []goFile
	for _, side := range sides {
		err := fs.WalkDir(fsys, side, func(name string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if entry.IsDir() {
				if base := entry.Name(); name != side && (base == "testdata" || base[0] == '.' || base[0] == '_') {
					return fs.SkipDir
				}
				return nil
			}
			if base := entry.Name(); path.Ext(name) != ".go" || base[0] == '.' || base[0] == '_' {
				return nil
			}
			src, err := fs.ReadFile(fsys, name)
			if err != nil {
				return err
			}
			syntax, err := parser.ParseFile(fset, name, src, parser.SkipObjectResolution)
			if err != nil {
				return err
			}
			files = append(files, goFile{path: name, fset: fset, syntax: syntax})
			return nil
		})
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			t.Fatal(err)
		}
	}
	return files
}

// repository holds the repository's Go files, parsed once for every test here. The walk starts at
// fixture.FindRepositoryRoot, so go test's cache keys none of what it reads, and the gate's uncached run rechecks it.
var repository struct {
	once  sync.Once
	files []goFile
}

// readRepository returns the repository's Go files under sides.
func readRepository(t *testing.T) []goFile {
	t.Helper()
	repository.once.Do(func() { repository.files = readGoFiles(t, os.DirFS(fixture.FindRepositoryRoot(t))) })
	if repository.files == nil {
		t.Fatal("no Go files under " + strings.Join(sides, ", "))
	}
	return repository.files
}

// failOnFindings fails the test on each finding, and on a rule of lint.yml's layout section that these tests do not
// hold.
func failOnFindings(t *testing.T, found []findings.Finding) {
	t.Helper()
	if err := scope.Lint.CheckRules("layout", rules); err != nil {
		t.Error(err)
	}
	for _, finding := range found {
		t.Errorf("%s", finding)
	}
}

// testKinds are the words a test of one subject may add to its subject's stem: outbox_kill_test.go is a kill test
// of outbox.go.
var testKinds = []string{"kill", "bench", "race"}

// isBesideCode reports a test that sits beside the code it tests, outside the flows (scope.Flows).
func isBesideCode(f goFile) bool {
	return f.isTest() && !slices.ContainsFunc(scope.Flows, func(flows string) bool {
		return scope.IsWithin(path.Dir(f.path), scope.ShortenPath(flows))
	})
}

// listSubjects returns the stems a test file's stem may name its subject by: itself, and itself less one of testKinds.
func listSubjects(stem string) []string {
	subjects := []string{stem}
	for _, kind := range testKinds {
		if subject, ok := strings.CutSuffix(stem, "_"+kind); ok {
			subjects = append(subjects, subject)
		}
	}
	return subjects
}

// findStrayTests returns each test beside code that names no code file of its folder by that file's stem, alone or
// with one of testKinds: a test of anything else, such as a flow across packages, has its home in a flows tree.
func findStrayTests(files []goFile) []findings.Finding {
	code := map[string]bool{}
	for _, f := range files {
		if !f.isTest() {
			code[f.path] = true
		}
	}
	var found []findings.Finding
	for _, f := range files {
		if !isBesideCode(f) {
			continue
		}
		dir, stem := path.Dir(f.path), strings.TrimSuffix(path.Base(f.path), "_test.go")
		if slices.ContainsFunc(listSubjects(stem), func(subject string) bool { return code[dir+"/"+subject+".go"] }) {
			continue
		}
		found = append(found, findings.Finding{
			Rule: "testsubject",
			Pos:  f.path,
			Message: fmt.Sprintf("%s.go is no file of %s: name a test for the one file it tests, or move it to its "+
				"flow's folder under core/flows or server/flows", stem, dir),
		})
	}
	return found
}

// listSharedPackages returns the folders of the packages under shared/ that stand alone: a package nested in another
// one's folder belongs to it, as database/gen is database's queries, and shared itself holds only the tree's doc.
func listSharedPackages(files []goFile) []string {
	var dirs []string
	for _, f := range files {
		shared := scope.ShortenPath(scope.Shared)
		if dir := path.Dir(f.path); !f.isTest() && scope.IsWithin(dir, shared) && dir != shared && !slices.Contains(dirs, dir) {
			dirs = append(dirs, dir)
		}
	}
	slices.Sort(dirs)
	var standing []string
	for _, dir := range dirs {
		if !slices.ContainsFunc(dirs, func(other string) bool { return other != dir && scope.IsWithin(dir, other) }) {
			standing = append(standing, dir)
		}
	}
	return standing
}

// findOneSidedPackages returns each side, core or server, that imports no package of a shared package's folder. Its
// tests count, since the harness serves only tests. A package one side alone imports moves to that side, and one
// that only another shared package imports moves into its importer's folder.
func findOneSidedPackages(files []goFile) []findings.Finding {
	type importer struct{ side, dir string }
	packages := listSharedPackages(files)
	imported := map[importer]bool{}
	for _, f := range files {
		side := strings.Split(f.path, "/")[0]
		if side == scope.ShortenPath(scope.Shared) {
			continue
		}
		for _, spec := range f.syntax.Imports {
			p, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				continue
			}
			for _, dir := range packages {
				if scope.IsWithin(p, scope.Root+"/"+dir) {
					imported[importer{side, dir}] = true
				}
			}
		}
	}
	var found []findings.Finding
	for _, dir := range packages {
		for _, side := range sides {
			if side != scope.ShortenPath(scope.Shared) && !imported[importer{side, dir}] {
				found = append(found, findings.Finding{
					Rule: "sharedowners",
					Pos:  dir,
					Message: fmt.Sprintf("nothing in %s imports %s: shared/ holds only what the core and the server "+
						"both import, so move it to its one importer", side, dir),
				})
			}
		}
	}
	return found
}

// A mounter is a generated name that mounts a service wherever product code names it: its package's import path, its
// name, and whether only a composite literal of it mounts, as of a type that a signature or a field also names.
type mounter struct {
	path, name string
	literal    bool
}

func (m mounter) String() string {
	if m.literal {
		return generatedPackages[m.path] + "." + m.name + "{}"
	}
	return generatedPackages[m.path] + "." + m.name
}

// mountOptions are lint.yml's settings for the rule mounts: the generated packages whose functions mount a service,
// the server API's handlers and the core's dispatcher.
type mountOptions struct {
	Handlers   scope.Package `yaml:"handlers"`
	Dispatcher scope.Package `yaml:"dispatcher"`
}

var (
	mountSettings  = scope.ReadSettings[mountOptions](scope.Lint.Layout, "mounts")
	serverHandlers = string(mountSettings.Handlers)
	coreDispatcher = string(mountSettings.Dispatcher)
)

// generatedPackages are the names the mounters' packages declare, which a file that imports one without naming it
// calls it by: a generated package's name is not its folder's.
var generatedPackages = map[string]string{serverHandlers: "apiv1" + scope.ServerSuffix, coreDispatcher: "corev1"}

// listMounters returns the functions that mount a service of the schema package pkg, and false for a package no rule
// here knows. A server API service mounts through its handler's constructor, which tools/lint/layers lets only
// api.Mount call. The core serves its services through one literal of the dispatcher's Services, a field per service,
// which Call and Subscribe dispatch to; the platform host is the app's, and the core binds it through its client.
func listMounters(pkg string, service *descriptorpb.ServiceDescriptorProto) ([]mounter, bool) {
	name := service.GetName()
	switch pkg {
	case "api.v1":
		return []mounter{{path: serverHandlers, name: "New" + name + "Handler"}}, true
	case "core.v1":
		if name == scope.HostService {
			return []mounter{{path: coreDispatcher, name: "New" + name + "Client"}}, true
		}
		return []mounter{{path: coreDispatcher, name: "Services", literal: true}}, true
	}
	return nil, false
}

// isTestSupport reports a file of a harness tree, which serves tests as a test does.
func isTestSupport(f goFile) bool {
	return scope.IsUnder(scope.Root+"/"+path.Dir(f.path), scope.Harness...)
}

// findMountSites returns where product code names each mounter: every reference, and apart from them every composite
// literal, in a file that is neither a test, nor test support, nor generated, which is where the mounter's package
// defines it. A stand-in that serves one service, or binds the host, for its tests mounts nothing the product serves.
func findMountSites(files []goFile) map[mounter][]string {
	sites := map[mounter][]string{}
	for _, f := range files {
		if f.isTest() || isTestSupport(f) || scope.IsInGen(f.path) {
			continue
		}
		importPaths := map[string]string{}
		for _, spec := range f.syntax.Imports {
			p, err := strconv.Unquote(spec.Path.Value)
			switch {
			case err != nil || generatedPackages[p] == "":
			case spec.Name != nil:
				importPaths[spec.Name.Name] = p
			default:
				importPaths[generatedPackages[p]] = p
			}
		}
		ast.Inspect(f.syntax, func(n ast.Node) bool {
			literal, ok := n.(*ast.CompositeLit)
			if ok {
				n = literal.Type
			}
			if sel, ok := n.(*ast.SelectorExpr); ok {
				if x, ok := sel.X.(*ast.Ident); ok && importPaths[x.Name] != "" {
					m := mounter{path: importPaths[x.Name], name: sel.Sel.Name, literal: literal != nil}
					sites[m] = append(sites[m], f.formatPos(sel.Pos()))
				}
			}
			return true
		})
	}
	return sites
}

// findMountProblems returns each service of schema/ in set that is not mounted exactly once by each of its mounters:
// every mount when there are more, or its absence. It reads the services from the schema, so a service the schema
// gains is held at once, and one in a package no rule knows fails.
func findMountProblems(fsys fs.FS, set []*descriptorpb.FileDescriptorProto, files []goFile) []findings.Finding {
	sites := findMountSites(files)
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
				switch at := sites[m]; {
				case len(at) == 0:
					found = append(found, findings.Finding{Rule: "mounts", Pos: source,
						Message: fmt.Sprintf("%s is never mounted: mount it once, through %s", service.GetName(), m)})
				case len(at) > 1:
					for _, pos := range at {
						found = append(found, findings.Finding{Rule: "mounts", Pos: pos,
							Message: fmt.Sprintf("%s is mounted %d times, through %s: a service mounts once, where "+
								"its side serves all of them", service.GetName(), len(at), m)})
					}
				}
			}
		}
	}
	return found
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

func TestTestsBesideCodeNameTheirFile(t *testing.T) {
	failOnFindings(t, findStrayTests(readRepository(t)))
}

func TestEverySharedPackageIsImportedByTheCoreAndTheServer(t *testing.T) {
	failOnFindings(t, findOneSidedPackages(readRepository(t)))
}

func TestEveryServiceOfTheSchemaIsMountedOnce(t *testing.T) {
	root := os.DirFS(fixture.FindRepositoryRoot(t))
	failOnFindings(t, findMountProblems(root, buildSchema(t), readRepository(t)))
}

// formatFindings returns each finding as its rule, its position and its message up to the remedy, in order.
func formatFindings(found []findings.Finding) []string {
	var out []string
	for _, f := range found {
		fault, _, _ := strings.Cut(f.Message, ": ")
		out = append(out, f.Rule+" @ "+f.Pos+": "+fault)
	}
	slices.Sort(out)
	return out
}

func makeGoFile(pkg, body string) *fstest.MapFile {
	return &fstest.MapFile{Data: []byte("package " + pkg + "\n" + body + "\n")}
}

func TestATestBesideCodeFailsWhenItNamesNoFile(t *testing.T) {
	stray := func(file string) []string {
		stem := strings.TrimSuffix(path.Base(file), "_test.go")
		return []string{"testsubject @ " + file + ": " + stem + ".go is no file of " + path.Dir(file)}
	}
	for name, c := range map[string]struct {
		file string
		body string
		want []string
	}{
		"a unit test":                    {"core/store/outbox_test.go", "", nil},
		"a kill test":                    {"core/store/outbox_kill_test.go", "", nil},
		"a bench test":                   {"core/store/outbox_bench_test.go", "", nil},
		"a race test":                    {"core/store/outbox_race_test.go", "", nil},
		"a test of a file named a kind":  {"core/store/queue_kill_test.go", "", nil},
		"a file the go command ignores":  {"core/store/_scratch_test.go", "", nil},
		"a flow":                         {"core/flows/sending/sending_test.go", "", nil},
		"a stand-in's own test":          {"core/harness/phone/phone_test.go", "", nil},
		"a behaviour beside code":        {"core/store/sending_test.go", "", stray("core/store/sending_test.go")},
		"a stem of a word inside a file": {"core/store/box_test.go", "", stray("core/store/box_test.go")},
		"an export of internals":         {"core/store/export_test.go", "", stray("core/store/export_test.go")},
		"two kinds":                      {"core/store/outbox_race_kill_test.go", "", stray("core/store/outbox_race_kill_test.go")},
	} {
		t.Run(name, func(t *testing.T) {
			fsys := fstest.MapFS{
				"core/store/outbox.go":        makeGoFile("store", ""),
				"core/store/queue_kill.go":    makeGoFile("store", ""),
				"core/harness/phone/phone.go": makeGoFile("phone", ""),
				c.file:                        makeGoFile(path.Base(path.Dir(c.file)), c.body),
			}
			got := formatFindings(findStrayTests(readGoFiles(t, fsys)))
			if !slices.Equal(got, c.want) {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}

func TestASharedPackageFailsWhenOneSideImportsNone(t *testing.T) {
	fsys := fstest.MapFS{
		"shared/shared.go":           makeGoFile("shared", ""),
		"shared/both/both.go":        makeGoFile("both", ""),
		"shared/both/gen/gen.go":     makeGoFile("gen", ""),
		"shared/tests/tests.go":      makeGoFile("tests", ""),
		"shared/server/server.go":    makeGoFile("server", ""),
		"shared/inner/inner.go":      makeGoFile("inner", ""),
		"shared/both/both_test.go":   makeGoFile("both", `import _ "telephone.computer/shared/inner"`),
		"core/store/store.go":        makeGoFile("store", `import _ "telephone.computer/shared/both"`),
		"core/store/store_test.go":   makeGoFile("store", `import _ "telephone.computer/shared/tests"`),
		"server/chats/chats.go":      makeGoFile("chats", `import _ "telephone.computer/shared/both/gen"`),
		"server/chats/chats_test.go": makeGoFile("chats", `import _ "telephone.computer/shared/tests"`),
		"server/state/state.go":      makeGoFile("state", `import _ "telephone.computer/shared/server"`),
	}
	want := []string{
		"sharedowners @ shared/inner: nothing in core imports shared/inner",
		"sharedowners @ shared/inner: nothing in server imports shared/inner",
		"sharedowners @ shared/server: nothing in core imports shared/server",
	}
	if got := formatFindings(findOneSidedPackages(readGoFiles(t, fsys))); !slices.Equal(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestAServiceFailsWhenMountedTwiceOrNever(t *testing.T) {
	services := `message_type { name: "M" }
		service { name: "OnceService" method { name: "Get" input_type: ".t.v1.M" output_type: ".t.v1.M" } }
		service { name: "TwiceService" method { name: "Get" input_type: ".t.v1.M" output_type: ".t.v1.M" } }
		service { name: "NeverService" method { name: "Get" input_type: ".t.v1.M" output_type: ".t.v1.M" } }`
	core := `message_type { name: "M" }
		service { name: "ReadService"
		  method { name: "Get" input_type: ".t.v1.M" output_type: ".t.v1.M" }
		  method { name: "Watch" input_type: ".t.v1.M" output_type: ".t.v1.M" server_streaming: true } }
		service { name: "` + scope.HostService + `" method { name: "Ask" input_type: ".t.v1.M" output_type: ".t.v1.M" } }`
	server := `import "telephone.computer/server/api/gen/api/v1/apiv1server"`
	corev1 := `import corev1 "telephone.computer/core/api/gen/core/v1"`
	fsys := fstest.MapFS{
		"schema/t/v1/t.proto": &fstest.MapFile{},
		"server/services/services.go": makeGoFile("services", server+`
			var _, _, _ = apiv1server.NewOnceServiceHandler, apiv1server.NewTwiceServiceHandler, apiv1server.NewTwiceServiceHandler`),
		"server/services/services_test.go": makeGoFile("services", server+`
			var _ = apiv1server.NewOnceServiceHandler`),
		"core/api/api.go": makeGoFile("api", corev1+`
			var _ = corev1.New`+scope.HostService+`Client
			var _ *corev1.Services = &corev1.Services{}`),
		"core/core.go":                     makeGoFile("core", corev1+"\nvar _ = corev1.Services{}"),
		"core/core_test.go":                makeGoFile("core", corev1+"\nvar _ = corev1.Services{}"),
		"core/api/gen/core/v1/dispatch.go": makeGoFile("corev1", "func Subscribe() {}"),
		"server/harness/endpoint/endpoint.go": makeGoFile("endpoint", server+`
			var _ = apiv1server.NewOnceServiceHandler`),
		"core/harness/app/app.go": makeGoFile("app", corev1+`
			var _ = corev1.New`+scope.HostService+`Client`),
	}
	for name, c := range map[string]struct {
		pkg, body string
		want      []string
	}{
		"the server API": {"api.v1", services, []string{
			"mounts @ schema/t/v1/t.proto: NeverService is never mounted",
			"mounts @ server/services/services.go:3:53: TwiceService is mounted 2 times, through apiv1server.NewTwiceServiceHandler",
			"mounts @ server/services/services.go:3:89: TwiceService is mounted 2 times, through apiv1server.NewTwiceServiceHandler",
		}},
		"the core API": {"core.v1", core, []string{
			"mounts @ core/api/api.go:4:30: ReadService is mounted 2 times, through corev1.Services{}",
			"mounts @ core/core.go:3:9: ReadService is mounted 2 times, through corev1.Services{}",
		}},
		"a package no rule knows": {"elsewhere.v1", services, []string{
			"mounts @ schema/t/v1/t.proto: no rule says how NeverService of package elsewhere.v1 mounts",
			"mounts @ schema/t/v1/t.proto: no rule says how OnceService of package elsewhere.v1 mounts",
			"mounts @ schema/t/v1/t.proto: no rule says how TwiceService of package elsewhere.v1 mounts",
		}},
	} {
		t.Run(name, func(t *testing.T) {
			set := []*descriptorpb.FileDescriptorProto{fixture.BuildProto(t, c.pkg, c.body, nil)}
			got := formatFindings(findMountProblems(fsys, set, readGoFiles(t, fsys)))
			if !slices.Equal(got, c.want) {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}
