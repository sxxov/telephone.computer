package opaque_test

import (
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"slices"
	"sync"
	"testing"

	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/internal/scope"
)

// The rules over shared/sensitive's types, which hold raw content and the server's secrets: each reads the package's
// exported types, so a type added there joins every rule, and each fails on leaky, a package that breaks it.

// sensitiveTypes are shared/sensitive's exported types, as the compiler sees them.
var sensitiveTypes = sync.OnceValues(func() ([]*types.Named, error) {
	pkgs, err := packages.Load(&packages.Config{Mode: packages.NeedName | packages.NeedTypes}, scope.Sensitive)
	if err != nil {
		return nil, err
	}
	if len(pkgs) != 1 || pkgs[0].Types == nil || len(pkgs[0].Errors) > 0 {
		return nil, errors.New("shared/sensitive does not load")
	}
	return listExportedTypes(pkgs[0].Types), nil
})

// leaky breaks each rule: Twin has Text's shape, Key is comparable, and Peek hands out what a Leak holds.
const leaky = `package sensitive

type redacted struct{}

func (redacted) String() string { return "[redacted]" }

type Text struct {
	redacted
	reveal func() string
}

type Twin struct {
	redacted
	reveal func() string
}

type Key struct{ id string }

type Leak struct {
	redacted
	reveal func() string
	size   int
}

func (l Leak) Peek() string { return l.reveal() }

type Err struct{ err error }

func (*Err) Error() string { return "[redacted]" }
`

var leakyTypes = sync.OnceValues(func() ([]*types.Named, error) {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, "leaky.go", leaky, 0)
	if err != nil {
		return nil, err
	}
	pkg, err := (&types.Config{}).Check("sensitive", fset, []*ast.File{file}, nil)
	if err != nil {
		return nil, err
	}
	return listExportedTypes(pkg), nil
})

func listExportedTypes(pkg *types.Package) []*types.Named {
	var named []*types.Named
	for _, name := range pkg.Scope().Names() {
		if obj, ok := pkg.Scope().Lookup(name).(*types.TypeName); ok && obj.Exported() {
			named = append(named, obj.Type().(*types.Named))
		}
	}
	return named
}

// sensitiveCases are the packages each rule judges: shared/sensitive, which passes it, and leaky, which does not.
var sensitiveCases = []struct {
	name  string
	types func() ([]*types.Named, error)
}{
	{"shared/sensitive", sensitiveTypes},
	{"leaky", leakyTypes},
}

// Comparing two values with == would test what they hold without revealing it: a guess at a credential among them.
// An error is handed out as a pointer, compared by identity as errors.Is does, so it is not among them.
func TestSensitiveValuesAreIncomparable(t *testing.T) {
	t.Parallel()
	failure := types.Universe.Lookup("error").Type().Underlying().(*types.Interface)
	want := map[string][]string{"shared/sensitive": nil, "leaky": {"sensitive.Key"}}
	for _, tc := range sensitiveCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			named, err := tc.types()
			if err != nil {
				t.Fatal(err)
			}
			var comparable []string
			for _, kind := range named {
				if !types.Implements(types.NewPointer(kind), failure) && types.Comparable(kind) {
					comparable = append(comparable, kind.String())
				}
			}
			if !slices.Equal(comparable, want[tc.name]) {
				t.Errorf("comparable: %q, want %q", comparable, want[tc.name])
			}
		})
	}
}

// A conversion is a reveal no analyzer sees: were Text and Secret alike in shape, Secret(text) would hand a secret's
// reader the content, and Text(secret) the content path a credential. No type, nor a pointer to one, converts into
// another.
func TestNoSensitiveTypeConvertsIntoAnother(t *testing.T) {
	t.Parallel()
	want := map[string][]string{"shared/sensitive": nil, "leaky": { // sorted
		"*sensitive.Text into *sensitive.Twin", "*sensitive.Twin into *sensitive.Text",
		"sensitive.Text into sensitive.Twin", "sensitive.Twin into sensitive.Text",
	}}
	for _, tc := range sensitiveCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			named, err := tc.types()
			if err != nil {
				t.Fatal(err)
			}
			var all []types.Type
			for _, kind := range named {
				all = append(all, kind, types.NewPointer(kind))
			}
			var converts []string
			for _, from := range all {
				for _, to := range all {
					if !types.Identical(from, to) && types.ConvertibleTo(from, to) {
						converts = append(converts, from.String()+" into "+to.String())
					}
				}
			}
			slices.Sort(converts)
			if !slices.Equal(converts, want[tc.name]) {
				t.Errorf("conversions: %q, want %q", converts, want[tc.name])
			}
		})
	}
}

// No method returns content, so no interface can: every method redacts or, for CountBytes, returns a length, and Scan
// only takes a value in. A new method that returned content would be a way out the analyzer misses, as leaky's Peek is.
func TestEverySensitiveMethodRedacts(t *testing.T) {
	t.Parallel()
	want := map[string][]string{
		"shared/sensitive": {
			// As and Is return a bool; As hands back the wrapped error only into a target of a type the caller names.
			"Err.As", "Err.Error", "Err.Format", "Err.GoString", "Err.Is", "Err.LogValue", "Err.MarshalJSON",
			"Err.MarshalText", "Err.String",
			"Identifier.Format", "Identifier.GoString", "Identifier.LogValue", "Identifier.MarshalJSON",
			"Identifier.MarshalText", "Identifier.String",
			"Media.CountBytes", "Media.Format", "Media.GoString", "Media.LogValue", "Media.MarshalJSON", "Media.MarshalText",
			"Media.String",
			"Secret.CountBytes", "Secret.Format", "Secret.GoString", "Secret.LogValue", "Secret.MarshalJSON",
			"Secret.MarshalText", "Secret.String",
			// Scan wraps a column it reads, and its error names no value; Text has no Value, which would return one.
			"Text.CountBytes", "Text.Format", "Text.GoString", "Text.LogValue", "Text.MarshalJSON", "Text.MarshalText",
			"Text.Scan", "Text.String",
		},
		"leaky": {"Err.Error", "Leak.Peek", "Leak.String", "Text.String", "Twin.String"},
	}
	for _, tc := range sensitiveCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			named, err := tc.types()
			if err != nil {
				t.Fatal(err)
			}
			methods := []string{}
			for _, kind := range named {
				set := types.NewMethodSet(types.NewPointer(kind))
				for i := range set.Len() {
					if method := set.At(i).Obj(); method.Exported() {
						methods = append(methods, kind.Obj().Name()+"."+method.Name())
					}
				}
			}
			slices.Sort(methods)
			if !slices.Equal(methods, want[tc.name]) {
				t.Errorf("methods %q, want %q", methods, want[tc.name])
			}
		})
	}
}
