package sensitive_test

import (
	"go/types"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"
	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint/sensitive"
)

func TestSensitive(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), sensitive.Analyzer,
		"telephone.computer/core/core",
		"telephone.computer/core/doorbell",
		"telephone.computer/server/api",
		"telephone.computer/server/api/gen/api/v1/apiv1connect",
		"telephone.computer/server/api/gen/api/v1/apiv1server",
		"telephone.computer/server/replyserver",
		"telephone.computer/server/identity/oidc",
		"telephone.computer/server/identity/session",
		"telephone.computer/server/ingest",
		"telephone.computer/server/llm",
		"telephone.computer/server/llm/gen",
		"telephone.computer/server/push/fcm",
		"telephone.computer/server/replica",
		"telephone.computer/shared/sensitive",
	)
}

func TestBinaryProtobufSinks(t *testing.T) {
	t.Parallel()
	root := fixture.PrepareListed(t, filepath.Join(analysistest.TestData(), "marshal"))
	analysistest.Run(t, root, sensitive.Analyzer, "telephone.computer/server/llm", "telephone.computer/server/identity/oidc")
}

// The rule names the encoders, consumers, sender and calls that answer by their full names, so a rename fails here
// instead of leaving the rule following nothing.
func TestTheNamedFunctionsAreDeclared(t *testing.T) {
	t.Parallel()
	named := slices.Concat(scope.Encoders, []string{scope.Sender}, scope.Answers)
	var paths []string
	for _, name := range named {
		path := strings.TrimPrefix(name, "(*")
		slash := strings.LastIndex(path, "/")
		path = path[:slash+strings.Index(path[slash:], ".")]
		if !slices.Contains(paths, path) {
			paths = append(paths, path)
		}
	}
	pkgs, err := packages.Load(&packages.Config{ // from source, which declares the unexported functions
		Mode: packages.NeedName | packages.NeedTypes | packages.NeedSyntax | packages.NeedTypesInfo,
	}, paths...)
	if err != nil {
		t.Fatal(err)
	}
	var declared []string
	for _, pkg := range pkgs {
		if pkg.Types == nil {
			t.Fatalf("%s has no types: %v", pkg.PkgPath, pkg.Errors)
		}
		for _, name := range pkg.Types.Scope().Names() {
			switch obj := pkg.Types.Scope().Lookup(name).(type) {
			case *types.Func:
				declared = append(declared, obj.FullName())
			case *types.TypeName:
				if named, ok := obj.Type().(*types.Named); ok {
					for method := range named.Methods() {
						declared = append(declared, method.FullName())
					}
				}
			}
		}
	}
	for _, name := range named {
		if !slices.Contains(declared, name) {
			t.Errorf("%s is not declared: the sensitive analyzer names it in tools/internal/scope", name)
		}
	}
}
