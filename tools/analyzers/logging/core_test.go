package logging

import (
	"errors"
	"go/types"
	"testing"

	"telephone.computer/tools/internal/scope"
)

// A package that reaches a shared/logging whose Attrs has no Err, as after a rename, fails the run rather than
// refusing nothing; one that does not reach shared/logging is not checked.
func TestTheCoreRuleFailsWhenSharedLoggingHasNoErr(t *testing.T) {
	t.Parallel()
	renamed := types.NewPackage(loggingPath, "logging")
	attrs := types.NewTypeName(0, renamed, "Attrs", nil)
	types.NewNamed(attrs, types.NewStruct(nil, nil), nil)
	renamed.Scope().Insert(attrs)
	core := types.NewPackage(scope.Root+"/core/client", "client")
	core.SetImports([]*types.Package{renamed})
	if fn, err := errMethod(core); fn != nil || !errors.Is(err, errNoErrMethod) {
		t.Errorf("errMethod of a package reaching a shared/logging with no Attrs.Err = %v, %v; want nil, %v", fn, err,
			errNoErrMethod)
	}
	alone := types.NewPackage(scope.Root+"/core/alone", "alone")
	if fn, err := errMethod(alone); fn != nil || err != nil {
		t.Errorf("errMethod of a package reaching no shared/logging = %v, %v; want nil, nil", fn, err)
	}
}
