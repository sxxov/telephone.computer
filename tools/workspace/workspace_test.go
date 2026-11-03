package workspace_test

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/tools/workspace"
)

func TestModules(t *testing.T) {
	cases := []struct {
		name, work string
		want       []string
		fails      bool
	}{
		{"a use block", "go 1.27.0\n\nuse (\n\t./core\n\t./server\n)\n", []string{"core", "server"}, false},
		{"single uses", "go 1.27.0\nuse ./shared\nuse tools/\n", []string{"shared", "tools"}, false},
		{"no module", "go 1.27.0\n", nil, true},
		{"outside the repository", "go 1.27.0\nuse ../elsewhere\n", nil, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			if err := os.WriteFile(filepath.Join(root, "go.work"), []byte(tc.work), 0o600); err != nil {
				t.Fatal(err)
			}
			got, err := workspace.Modules(root)
			if tc.fails {
				if err == nil {
					t.Fatalf("Modules = %v, want an error", got)
				}
				return
			}
			if err != nil || !slices.Equal(got, tc.want) {
				t.Fatalf("Modules = %v, %v; want %v", got, err, tc.want)
			}
		})
	}
}

func TestPatterns(t *testing.T) {
	got := workspace.Patterns([]string{"core", "tools"})
	if want := []string{"./core/...", "./tools/..."}; !slices.Equal(got, want) {
		t.Fatalf("Patterns = %v, want %v", got, want)
	}
}

func TestExpand(t *testing.T) {
	got := workspace.Expand([]string{"lint", "{patterns}", "--", "{modules}", "x{modules}"}, []string{"core", "tools"})
	want := []string{"lint", "./core/...", "./tools/...", "--", "core", "tools", "x{modules}"}
	if !slices.Equal(got, want) {
		t.Fatalf("Expand = %v, want %v", got, want)
	}
}

// The repository's own go.work parses, and lists the modules the checks must cover.
func TestRepository(t *testing.T) {
	modules, err := workspace.Modules(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	for _, module := range []string{"core", "server", "shared", "tools"} {
		if !slices.Contains(modules, module) {
			t.Errorf("go.work does not use %s: %v", module, modules)
		}
	}
}
