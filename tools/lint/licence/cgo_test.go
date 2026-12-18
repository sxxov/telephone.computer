package licence_test

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/workspace"
	"telephone.computer/tools/lint/licence"
)

func TestCheckCgoReportsNativeCodeOutsideTheAllowedPackages(t *testing.T) {
	t.Parallel()
	allowed := []string{"github.com/mattn/go-sqlite3", "go.mau.fi/webp"}
	cgoFiles := []string{"binding.go"}
	example := &struct{ Path string }{Path: "example.com"}
	for _, tc := range []struct {
		pkg       workspace.Package
		forbidden bool
	}{
		{pkg: workspace.Package{ImportPath: "runtime/cgo", CgoFiles: cgoFiles}},
		{pkg: workspace.Package{
			ImportPath: "github.com/mattn/go-sqlite3", Module: &struct{ Path string }{Path: "github.com/mattn/go-sqlite3"},
			CgoFiles: cgoFiles,
		}},
		{pkg: workspace.Package{
			ImportPath: "go.mau.fi/webp/internal/x", Module: &struct{ Path string }{Path: "go.mau.fi/webp"}, CgoFiles: cgoFiles,
		}},
		{pkg: workspace.Package{ImportPath: "example.com/pure", Module: example}},
		{pkg: workspace.Package{ImportPath: "example.com/newc", Module: example, CgoFiles: cgoFiles}, forbidden: true},
		{pkg: workspace.Package{ImportPath: "example.com/object", Module: example, SysoFiles: []string{"native_arm64.syso"}}, forbidden: true},
		{pkg: workspace.Package{ImportPath: "example.com/swig", Module: example, SwigFiles: []string{"binding.swig"}}, forbidden: true},
		{pkg: workspace.Package{ImportPath: "example.com/swigcxx", Module: example, SwigCXXFiles: []string{"binding.swigcxx"}}, forbidden: true},
	} {
		t.Run(tc.pkg.ImportPath, func(t *testing.T) {
			t.Parallel()
			var want []licence.CgoViolation
			if tc.forbidden {
				want = []licence.CgoViolation{{Package: tc.pkg.ImportPath}}
			}
			if got := licence.CheckCgo([]workspace.Package{tc.pkg}, allowed); !slices.Equal(got, want) {
				t.Errorf("native code violations: got %v, want %v", got, want)
			}
		})
	}
}
