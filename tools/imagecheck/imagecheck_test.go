package imagecheck

import (
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/workspace"
)

// root is the repository's root, from this package's folder.
const root = "../.."

// workspaceFiles are the files a workspace build reads before any source: go.work and go.work.sum, then each module's
// go.mod and go.sum, as the repository holds them (a module with no dependency has no go.sum).
func workspaceFiles() ([]string, error) {
	modules, err := workspace.Modules(root)
	if err != nil {
		return nil, err
	}
	files := []string{"go.work", "go.work.sum"}
	for _, module := range modules {
		files = append(files, path.Join(module, "go.mod"), path.Join(module, "go.sum"))
	}
	var present []string
	for _, file := range files {
		if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(file))); err == nil {
			present = append(present, file)
		} else if !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
	}
	return present, nil
}

func TestTheServerImageCarriesEveryWorkspaceModulesGoFiles(t *testing.T) {
	t.Parallel()
	files, err := workspaceFiles()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(files, "server/go.mod") {
		t.Fatalf("go.work's files are %q: the server's module is missing, so this test reads the wrong go.work", files)
	}
	dockerfile, err := os.ReadFile(filepath.Join(root, "server", "Dockerfile"))
	if err != nil {
		t.Fatal(err)
	}
	ignore, err := os.ReadFile(filepath.Join(root, "server", "Dockerfile.dockerignore"))
	if err != nil {
		t.Fatal(err)
	}
	problems, err := missing(files, string(dockerfile), string(ignore))
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range problems {
		t.Errorf("server/Dockerfile: %s", p)
	}
}

// Each case is a Dockerfile and its .dockerignore over the files of a workspace of core and evals, and what missing
// finds.
func TestAModuleTheImageMissesFails(t *testing.T) {
	t.Parallel()
	const (
		copies = "FROM golang AS build\nCOPY go.work* ./\nCOPY core/go.* core/\nCOPY evals/go.* evals/\n" +
			"COPY --from=build /out/server /server\n"
		allows = "*\n!go.work\n!go.work.sum\n!core/go.mod\n!core/go.sum\n!evals/go.mod\n!evals/go.sum\n**/*_test.go\n"
	)
	files := []string{"go.work", "go.work.sum", "core/go.mod", "core/go.sum", "evals/go.mod", "evals/go.sum"}
	for name, tc := range map[string]struct {
		dockerfile, ignore string
		want               []string
	}{
		"every file copied and in the context": {copies, allows, nil},
		"a whole module folder copied":         {strings.Replace(copies, "COPY evals/go.* evals/", "COPY evals/ evals/", 1), "*\n!go.work*\n!core/go.*\n!evals/\n", nil},
		"a module with no COPY line": {
			strings.Replace(copies, "COPY evals/go.* evals/\n", "", 1), allows,
			[]string{"no COPY line copies evals/go.mod", "no COPY line copies evals/go.sum"},
		},
		"a module only a later stage copies from another": {
			strings.Replace(copies, "COPY evals/go.* evals/", "COPY --from=build evals/go.* evals/", 1), allows,
			[]string{"no COPY line copies evals/go.mod", "no COPY line copies evals/go.sum"},
		},
		"a module the context leaves out": {
			copies, strings.Replace(allows, "!evals/go.mod\n!evals/go.sum\n", "", 1),
			[]string{"the .dockerignore leaves evals/go.mod out of the build context",
				"the .dockerignore leaves evals/go.sum out of the build context"},
		},
		"a go.sum a later line leaves out again": {
			copies, allows + "evals/go.sum\n", []string{"the .dockerignore leaves evals/go.sum out of the build context"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := missing(files, tc.dockerfile, tc.ignore)
			if err != nil || !slices.Equal(got, tc.want) {
				t.Errorf("missing = %q, %v; want %q", got, err, tc.want)
			}
		})
	}
}

func TestACopyLineTheTestCannotReadFails(t *testing.T) {
	t.Parallel()
	if _, err := missing([]string{"core/go.mod"}, "COPY [\"core/go.mod\", \"core/\"]\n", ""); err == nil {
		t.Fatal("a COPY line in JSON form was read, want an error: the test reads only the plain form")
	}
}

// missing returns, for each of files the image would lack, why: no COPY line copies it, or the .dockerignore leaves it
// out of the build context.
func missing(files []string, dockerfile, ignore string) ([]string, error) {
	sources, err := copySources(dockerfile)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, file := range files {
		if !slices.ContainsFunc(sources, func(source string) bool { return covers(source, file) }) {
			out = append(out, "no COPY line copies "+file)
		}
	}
	for _, file := range files {
		if excluded(ignore, file) {
			out = append(out, "the .dockerignore leaves "+file+" out of the build context")
		}
	}
	return out, nil
}

// copySources returns the sources of every COPY line in the plain form that copies from the build context: not one
// that copies --from another stage or image.
func copySources(dockerfile string) ([]string, error) {
	var sources []string
	for line := range strings.Lines(dockerfile) {
		fields := strings.Fields(line)
		if len(fields) == 0 || !strings.EqualFold(fields[0], "COPY") {
			continue
		}
		args := fields[1:]
		fromContext := true
		for len(args) > 0 && strings.HasPrefix(args[0], "--") {
			fromContext = fromContext && !strings.HasPrefix(args[0], "--from=")
			args = args[1:]
		}
		if len(args) < 2 || strings.HasPrefix(args[0], "[") {
			return nil, errors.New("a COPY line this test cannot read: " + strings.TrimSpace(line))
		}
		if fromContext {
			sources = append(sources, args[:len(args)-1]...)
		}
	}
	return sources, nil
}

// covers reports whether the COPY source copies file: the source's pattern matches the file or a folder holding it.
func covers(source, file string) bool {
	pattern := path.Clean(strings.TrimPrefix(source, "./"))
	for name := file; name != "."; name = path.Dir(name) {
		if ok, err := path.Match(pattern, name); err == nil && ok {
			return true
		}
	}
	return false
}

// excluded reports whether the .dockerignore leaves file out of the build context, as Docker reads it: the last
// pattern that matches the file, or a folder holding it, decides, and one starting with ! keeps it in. ** matches any
// number of folders.
func excluded(ignore, file string) bool {
	out := false
	for line := range strings.Lines(ignore) {
		pattern := strings.TrimSpace(line)
		if pattern == "" || strings.HasPrefix(pattern, "#") {
			continue
		}
		keep := strings.HasPrefix(pattern, "!")
		segments := strings.Split(path.Clean(strings.TrimPrefix(strings.TrimPrefix(pattern, "!"), "/")), "/")
		for name := file; name != "."; name = path.Dir(name) {
			if glob(segments, strings.Split(name, "/")) {
				out = !keep
				break
			}
		}
	}
	return out
}

// glob matches a path's segments against a pattern's, each by path.Match, where ** matches any number of segments.
func glob(pattern, name []string) bool {
	if len(pattern) == 0 {
		return len(name) == 0
	}
	if pattern[0] == "**" {
		for i := range len(name) + 1 {
			if glob(pattern[1:], name[i:]) {
				return true
			}
		}
		return false
	}
	if len(name) == 0 {
		return false
	}
	ok, err := path.Match(pattern[0], name[0])
	return err == nil && ok && glob(pattern[1:], name[1:])
}
