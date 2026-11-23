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

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/protoset"
	"telephone.computer/tools/internal/scope"
)

// rules are every rule these tests hold to the baseline, as its rules line names them.
var rules = []string{"mounts", "sharedowners", "testfakes", "testsubject"}

// baselineFile sits with the analyzers' baselines, where the gate holds every baseline to shrinking.
const baselineFile = "../baselines/layout.txt"

// sides are the product modules' folders, whose Go these rules place: the core, the server, and what the two share.
var sides = listSides()

func listSides() []string {
	var folders []string
	for _, product := range scope.Products {
		folders = append(folders, scope.Short(product))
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
// fixture.RepositoryRoot, so go test's cache keys none of what it reads, and the gate's uncached run rechecks it.
var repository struct {
	once  sync.Once
	files []goFile
}

// readRepository returns the repository's Go files under sides.
func readRepository(t *testing.T) []goFile {
	t.Helper()
	repository.once.Do(func() { repository.files = readGoFiles(t, os.DirFS(fixture.RepositoryRoot(t))) })
	if repository.files == nil {
		t.Fatal("no Go files under " + strings.Join(sides, ", "))
	}
	return repository.files
}

// holdToBaseline fails the test on each finding of ran's rules that the baseline does not tolerate, and on each entry
// of theirs found less often than it says: the change that fixes a finding lowers its entry.
func holdToBaseline(t *testing.T, ran []string, found []baselines.Finding) {
	t.Helper()
	file, err := findings.Read(baselineFile)
	if err != nil {
		t.Fatal(err)
	}
	for _, problem := range file.RuleProblems(rules) {
		t.Errorf("%s: %s", baselineFile, problem)
	}
	var entries []baselines.Entry
	for _, entry := range file.Entries {
		if slices.Contains(ran, entry.Rule) {
			entries = append(entries, entry)
		}
	}
	over, stale := baselines.Compare(entries, found)
	for _, finding := range over {
		t.Errorf("%s", finding)
	}
	for _, entry := range stale {
		t.Errorf("%s: the tree now holds %d of %s: lower its entry to that, or remove it at 0", baselineFile,
			entry.Count, entry.Key)
	}
}

// testKinds are the words a test of one subject may add to its subject's stem: outbox_kill_test.go is a kill test
// of outbox.go.
var testKinds = []string{"kill", "bench", "race"}

// testHomes are the trees whose tests drive behaviour rather than test one file: the flows, through the public API,
// and the server's L5 system tests. Their tests name no file beside them.
var testHomes = []string{"core/flows", "server/flows", "server/system"}

// isBesideCode reports a test that sits beside the code it tests, outside testHomes.
func isBesideCode(f goFile) bool {
	return f.isTest() && !scope.Within(path.Dir(f.path), testHomes...)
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
func findStrayTests(files []goFile) []baselines.Finding {
	code := map[string]bool{}
	for _, f := range files {
		if !f.isTest() {
			code[f.path] = true
		}
	}
	var findings []baselines.Finding
	for _, f := range files {
		if !isBesideCode(f) {
			continue
		}
		dir, stem := path.Dir(f.path), strings.TrimSuffix(path.Base(f.path), "_test.go")
		if slices.ContainsFunc(listSubjects(stem), func(subject string) bool { return code[dir+"/"+subject+".go"] }) {
			continue
		}
		findings = append(findings, baselines.Finding{
			Key: baselines.Key{Rule: "testsubject", File: f.path},
			Pos: f.path,
			Message: fmt.Sprintf("%s.go is no file of %s: name a test for the one file it tests, or move it to its "+
				"flow's folder under core/flows or server/flows", stem, dir),
		})
	}
	return findings
}

// findFakeOwner returns the package that owns the harness package fake, and false for one that serves every package:
// a fake nested in a product package's folder stands in for that package's world, while shared's own harness
// packages and the harness trees' serve every test.
func findFakeOwner(fake string) (string, bool) {
	owner := path.Dir(fake)
	return owner, owner != "shared" && path.Base(owner) != "harness"
}

// findForeignFakes returns each import, by a test beside code, of a fake among harness that another package owns.
// Only the owner's tests and the fake's own import it; a test that needs another package's fake drives a flow, and is
// a flow's.
func findForeignFakes(files []goFile, harness []string) []baselines.Finding {
	var findings []baselines.Finding
	for _, f := range files {
		if !isBesideCode(f) {
			continue
		}
		dir := path.Dir(f.path)
		for _, spec := range f.syntax.Imports {
			imported, err := strconv.Unquote(spec.Path.Value)
			if err != nil || !slices.Contains(harness, imported) {
				continue
			}
			fake := scope.Short(imported)
			if owner, owned := findFakeOwner(fake); owned && dir != owner && dir != fake {
				findings = append(findings, baselines.Finding{
					Key: baselines.Key{Rule: "testfakes", File: f.path, Scope: fake},
					Pos: f.formatPos(spec.Pos()),
					Message: fmt.Sprintf("a test of %s imports %s, the fake of %s, which only %s's tests import: a "+
						"test that needs it drives a flow, under core/flows or server/flows", dir, fake, owner, owner),
				})
			}
		}
	}
	return findings
}

// listSharedPackages returns the folders of the packages under shared/ that stand alone: a package nested in another
// one's folder belongs to it, as sqltx/gen is sqltx's queries, and shared itself holds only the tree's doc.
func listSharedPackages(files []goFile) []string {
	var dirs []string
	for _, f := range files {
		if dir := path.Dir(f.path); !f.isTest() && scope.Within(dir, "shared") && dir != "shared" &&
			!slices.Contains(dirs, dir) {
			dirs = append(dirs, dir)
		}
	}
	slices.Sort(dirs)
	var standing []string
	for _, dir := range dirs {
		if !slices.ContainsFunc(dirs, func(other string) bool { return other != dir && scope.Within(dir, other) }) {
			standing = append(standing, dir)
		}
	}
	return standing
}

// findOneSidedPackages returns each side, core or server, that imports no package of a shared package's folder. Its
// tests count, since the harness serves only tests. A package one side alone imports moves to that side, and one
// that only another shared package imports moves into its importer's folder.
func findOneSidedPackages(files []goFile) []baselines.Finding {
	type importer struct{ side, dir string }
	packages := listSharedPackages(files)
	imported := map[importer]bool{}
	for _, f := range files {
		side := strings.Split(f.path, "/")[0]
		if side == "shared" {
			continue
		}
		for _, spec := range f.syntax.Imports {
			p, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				continue
			}
			for _, dir := range packages {
				if scope.Within(p, scope.Root+"/"+dir) {
					imported[importer{side, dir}] = true
				}
			}
		}
	}
	var findings []baselines.Finding
	for _, dir := range packages {
		for _, side := range sides {
			if side != "shared" && !imported[importer{side, dir}] {
				findings = append(findings, baselines.Finding{
					Key: baselines.Key{Rule: "sharedowners", File: dir, Scope: side},
					Pos: dir,
					Message: fmt.Sprintf("nothing in %s imports %s: shared/ holds only what the core and the server "+
						"both import, so move it to its one importer", side, dir),
				})
			}
		}
	}
	return findings
}

// A mounter is a generated function that mounts a service wherever product code names it: its package's import path,
// and its name.
type mounter struct {
	path, name string
}

func (m mounter) String() string { return generatedPackages[m.path] + "." + m.name }

const (
	serverHandlers = scope.Root + "/server/api/gen/api/v1/apiv1" + scope.ServerSuffix
	coreDispatcher = scope.Root + "/core/api/gen/core/v1"
)

// generatedPackages are the names the mounters' packages declare, which a file that imports one without naming it
// calls it by: a generated package's name is not its folder's.
var generatedPackages = map[string]string{serverHandlers: "apiv1" + scope.ServerSuffix, coreDispatcher: "corev1"}

// listMounters returns the functions that mount a service of the schema package pkg, and false for a package no rule
// here knows. A server API service mounts through its handler's constructor, which tools/analyzers/layers lets only
// api.Mount call. The core serves its services through the dispatcher's Call, for a unary method, and Subscribe, for
// a streaming one; the platform host is the app's, and the core binds it through its client.
func listMounters(pkg string, service *descriptorpb.ServiceDescriptorProto) ([]mounter, bool) {
	name := service.GetName()
	switch pkg {
	case "api.v1":
		return []mounter{{serverHandlers, "New" + name + "Handler"}}, true
	case "core.v1":
		if name == scope.HostService {
			return []mounter{{coreDispatcher, "New" + name + "Client"}}, true
		}
		var mounters []mounter
		for _, method := range service.GetMethod() {
			m := mounter{coreDispatcher, "Call"}
			if method.GetServerStreaming() {
				m.name = "Subscribe"
			}
			if !slices.Contains(mounters, m) {
				mounters = append(mounters, m)
			}
		}
		return mounters, true
	}
	return nil, false
}

// isTestSupport reports a file of a harness package, or of a harness tree, which serves tests as a test does.
func isTestSupport(f goFile, harness []string) bool {
	dir := path.Dir(f.path)
	return scope.Under(scope.Root+"/"+dir, harness...) ||
		slices.ContainsFunc(sides, func(side string) bool { return scope.Within(dir, side+"/harness") })
}

// findMountSites returns where product code names each mounter: every reference in a file that is neither a test, nor
// test support among harness, nor generated, which is where the mounter's package defines it. A stand-in that serves
// one service, or binds the host, for its tests mounts nothing the product serves.
func findMountSites(files []goFile, harness []string) map[mounter][]string {
	sites := map[mounter][]string{}
	for _, f := range files {
		if f.isTest() || isTestSupport(f, harness) || scope.InGen(f.path) {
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
			if sel, ok := n.(*ast.SelectorExpr); ok {
				if x, ok := sel.X.(*ast.Ident); ok && importPaths[x.Name] != "" {
					m := mounter{importPaths[x.Name], sel.Sel.Name}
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
func findMountProblems(fsys fs.FS, set []*descriptorpb.FileDescriptorProto, files []goFile,
	harness []string,
) []baselines.Finding {
	sites := findMountSites(files, harness)
	var findings []baselines.Finding
	for _, file := range set {
		source := "schema/" + file.GetName()
		if _, err := fs.Stat(fsys, source); err != nil {
			continue // an input of the build that schema/ does not hold: a dependency, or a test's schema
		}
		for _, service := range file.GetService() {
			mounters, known := listMounters(file.GetPackage(), service)
			if !known {
				findings = append(findings, baselines.Finding{
					Key: baselines.Key{Rule: "mounts", File: source, Scope: service.GetName()},
					Pos: source,
					Message: fmt.Sprintf("no rule says how package %s's services mount: add its case to listMounters",
						file.GetPackage()),
				})
			}
			for _, m := range mounters {
				key := baselines.Key{Rule: "mounts", File: source, Scope: service.GetName() + "." + m.name}
				switch at := sites[m]; {
				case len(at) == 0:
					findings = append(findings, baselines.Finding{Key: key, Pos: source,
						Message: fmt.Sprintf("%s is never mounted: mount it once, through %s", service.GetName(), m)})
				case len(at) > 1:
					for _, pos := range at {
						findings = append(findings, baselines.Finding{Key: key, Pos: pos,
							Message: fmt.Sprintf("%s is mounted %d times, through %s: a service mounts once, where "+
								"its side serves all of them", service.GetName(), len(at), m)})
					}
				}
			}
		}
	}
	return findings
}

func buildSchema(t *testing.T) []*descriptorpb.FileDescriptorProto {
	t.Helper()
	fixture.Outside(t, "buf.yaml")
	fixture.Outside(t, "buf.lock")
	set, err := protoset.Build(fixture.RepositoryRoot(t))
	if err != nil {
		t.Fatalf("%v (the test needs mise's buf on PATH: run it through mise)", err)
	}
	return set.GetFile()
}

func TestTestsBesideCodeNameTheirFileAndImportOnlyTheirOwnFakes(t *testing.T) {
	files := readRepository(t)
	holdToBaseline(t, []string{"testsubject", "testfakes"},
		append(findStrayTests(files), findForeignFakes(files, scope.Harness)...))
}

func TestEverySharedPackageIsImportedByTheCoreAndTheServer(t *testing.T) {
	holdToBaseline(t, []string{"sharedowners"}, findOneSidedPackages(readRepository(t)))
}

func TestEveryServiceOfTheSchemaIsMountedOnce(t *testing.T) {
	root := os.DirFS(fixture.RepositoryRoot(t))
	holdToBaseline(t, []string{"mounts"}, findMountProblems(root, buildSchema(t), readRepository(t), scope.Harness))
}

func formatFindings(findings []baselines.Finding) []string {
	var out []string
	for _, f := range findings {
		out = append(out, f.Key.String()+" @ "+f.Pos)
	}
	slices.Sort(out)
	return out
}

func makeGoFile(pkg, body string) *fstest.MapFile {
	return &fstest.MapFile{Data: []byte("package " + pkg + "\n" + body + "\n")}
}

func TestATestBesideCodeFailsWhenItNamesNoFileOrImportsAnothersFake(t *testing.T) {
	fake := `import _ "telephone.computer/core/networks/whatsapp/whatsapptest"`
	stray := func(file string) []string { return []string{"testsubject " + file + "# @ " + file} }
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
		"a flow":                         {"core/flows/sending/sending_test.go", fake, nil},
		"a system test":                  {"server/system/system_test.go", "", nil},
		"the owner's own fake":           {"core/networks/whatsapp/whatsapp_test.go", fake, nil},
		"the fake's own test":            {"core/networks/whatsapp/whatsapptest/whatsapptest_test.go", fake, nil},
		"shared's harness":               {"core/store/outbox_test.go", `import _ "telephone.computer/shared/harness/sink"`, nil},
		"a harness tree's stand-in":      {"core/store/outbox_test.go", `import _ "telephone.computer/core/harness/phone"`, nil},
		"a behaviour beside code":        {"core/store/sending_test.go", "", stray("core/store/sending_test.go")},
		"a stem of a word inside a file": {"core/store/box_test.go", "", stray("core/store/box_test.go")},
		"an export of internals":         {"core/store/export_test.go", "", stray("core/store/export_test.go")},
		"two kinds":                      {"core/store/outbox_race_kill_test.go", "", stray("core/store/outbox_race_kill_test.go")},
		"another package's fake": {"core/store/outbox_test.go", fake, []string{
			"testfakes core/store/outbox_test.go#core/networks/whatsapp/whatsapptest @ core/store/outbox_test.go:2:8"}},
	} {
		t.Run(name, func(t *testing.T) {
			fsys := fstest.MapFS{
				"core/store/outbox.go":                                makeGoFile("store", ""),
				"core/store/queue_kill.go":                            makeGoFile("store", ""),
				"core/networks/whatsapp/whatsapp.go":                  makeGoFile("whatsapp", ""),
				"core/networks/whatsapp/whatsapptest/whatsapptest.go": makeGoFile("whatsapptest", ""),
				"core/harness/phone/phone.go":                         makeGoFile("phone", ""),
				"shared/harness/sink/sink.go":                         makeGoFile("sink", ""),
				c.file:                                                makeGoFile(path.Base(path.Dir(c.file)), c.body),
			}
			harness := []string{scope.Root + "/core/networks/whatsapp/whatsapptest", scope.Root + "/core/harness/phone",
				scope.Root + "/shared/harness/sink"}
			files := readGoFiles(t, fsys)
			got := formatFindings(append(findStrayTests(files), findForeignFakes(files, harness)...))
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
		"sharedowners shared/inner#core @ shared/inner",
		"sharedowners shared/inner#server @ shared/inner",
		"sharedowners shared/server#core @ shared/server",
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
			var _, _ = corev1.Call, corev1.New`+scope.HostService+`Client`),
		"core/api/gen/core/v1/dispatch.go": makeGoFile("corev1", "func Subscribe() {}"),
		"server/harness/endpoint/endpoint.go": makeGoFile("endpoint", server+`
			var _ = apiv1server.NewOnceServiceHandler`),
		"core/harness/app/app.go": makeGoFile("app", corev1+`
			var _ = corev1.New`+scope.HostService+`Client`),
	}
	harness := []string{scope.Root + "/server/harness/endpoint"}
	for name, c := range map[string]struct {
		pkg, body string
		want      []string
	}{
		"the server API": {"api.v1", services, []string{
			"mounts schema/t/v1/t.proto#NeverService.NewNeverServiceHandler @ schema/t/v1/t.proto",
			"mounts schema/t/v1/t.proto#TwiceService.NewTwiceServiceHandler @ server/services/services.go:3:53",
			"mounts schema/t/v1/t.proto#TwiceService.NewTwiceServiceHandler @ server/services/services.go:3:89",
		}},
		"the core API": {"core.v1", core, []string{
			"mounts schema/t/v1/t.proto#ReadService.Subscribe @ schema/t/v1/t.proto",
		}},
		"a package no rule knows": {"elsewhere.v1", services, []string{
			"mounts schema/t/v1/t.proto#NeverService @ schema/t/v1/t.proto",
			"mounts schema/t/v1/t.proto#OnceService @ schema/t/v1/t.proto",
			"mounts schema/t/v1/t.proto#TwiceService @ schema/t/v1/t.proto",
		}},
	} {
		t.Run(name, func(t *testing.T) {
			set := []*descriptorpb.FileDescriptorProto{fixture.Proto(t, c.pkg, c.body, nil)}
			got := formatFindings(findMountProblems(fsys, set, readGoFiles(t, fsys), harness))
			if !slices.Equal(got, c.want) {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}
