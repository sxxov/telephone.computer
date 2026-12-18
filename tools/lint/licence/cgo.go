package licence

import (
	"fmt"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
)

// CgoViolation is a package of the apps' build that holds native code no proposal admits.
type CgoViolation struct{ Package string }

func (v CgoViolation) String() string {
	return fmt.Sprintf("%s holds native code, which the apps take only by proposal: name it in scope.Cgo with its proposal", v.Package)
}

// CheckCgo returns every package outside the standard library that holds native code and lies under none of allowed.
func CheckCgo(packages []workspace.Package, allowed []string) []CgoViolation {
	var violations []CgoViolation
	for _, pkg := range packages {
		nativeFiles := len(pkg.CgoFiles) + len(pkg.SysoFiles) + len(pkg.SwigFiles) + len(pkg.SwigCXXFiles)
		if pkg.Module == nil || nativeFiles == 0 || scope.IsUnder(pkg.ImportPath, allowed...) {
			continue
		}
		violations = append(violations, CgoViolation{Package: pkg.ImportPath})
	}
	return violations
}
