package sensitive

import (
	"errors"
	"go/ast"
	"go/build"
	"go/importer"
	"go/parser"
	"go/token"
	"go/types"
	"slices"
	"sync"
	"testing"
)

// kinds are the package's exported types, read from its own source, so that a type added to the package joins every
// test that ranges over them.
var kinds = sync.OnceValues(declared)

// declared type-checks the package's source and returns its exported types.
func declared() ([]*types.Named, error) {
	dir, err := build.ImportDir(".", 0)
	if err != nil {
		return nil, err
	}
	fset := token.NewFileSet()
	var files []*ast.File
	for _, name := range dir.GoFiles {
		file, err := parser.ParseFile(fset, name, nil, 0)
		if err != nil {
			return nil, err
		}
		files = append(files, file)
	}
	// Under the package's name, so that its types print as sensitive.Text.
	pkg, err := (&types.Config{Importer: importer.Default()}).Check(dir.Name, fset, files, nil)
	if err != nil {
		return nil, err
	}
	var named []*types.Named
	for _, name := range pkg.Scope().Names() {
		if obj, ok := pkg.Scope().Lookup(name).(*types.TypeName); ok && obj.Exported() {
			named = append(named, obj.Type().(*types.Named))
		}
	}
	if len(named) == 0 {
		return nil, errors.New("the package declares no exported type")
	}
	return named, nil
}

// Comparing two values with == would test what they hold without revealing it: a guess at a credential among them.
// An error is handed out as a pointer, compared by identity as errors.Is does, so it is not among them.
func TestValuesAreIncomparable(t *testing.T) {
	named, err := kinds()
	if err != nil {
		t.Fatal(err)
	}
	failure := types.Universe.Lookup("error").Type().Underlying().(*types.Interface)
	for _, kind := range named {
		if !types.Implements(types.NewPointer(kind), failure) && types.Comparable(kind) {
			t.Errorf("%s is comparable", kind)
		}
	}
}

// A conversion is a reveal no analyzer sees: were Text and Secret alike in shape, Secret(text) would hand a secret's
// reader the content, and Text(secret) the content path a credential. No type, nor a pointer to one, converts into
// another.
func TestNoTypeConvertsIntoAnother(t *testing.T) {
	named, err := kinds()
	if err != nil {
		t.Fatal(err)
	}
	var all []types.Type
	for _, kind := range named {
		all = append(all, kind, types.NewPointer(kind))
	}
	for _, from := range all {
		for _, to := range all {
			if !types.Identical(from, to) && types.ConvertibleTo(from, to) {
				t.Errorf("%s converts into %s", from, to)
			}
		}
	}
}

// No method returns content, so no interface can: every method redacts or, for Len, returns a length. A new method
// that returned content would be a way out the analyzer misses.
func TestEveryMethodRedacts(t *testing.T) {
	named, err := kinds()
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
	want := []string{
		// As and Is return a bool; As hands back the wrapped error only into a target of a type the caller names.
		"Err.As", "Err.Error", "Err.Format", "Err.GoString", "Err.Is", "Err.LogValue", "Err.MarshalJSON",
		"Err.MarshalText", "Err.String",
		"Media.Format", "Media.GoString", "Media.Len", "Media.LogValue", "Media.MarshalJSON", "Media.MarshalText",
		"Media.String",
		"Secret.Format", "Secret.GoString", "Secret.Len", "Secret.LogValue", "Secret.MarshalJSON", "Secret.MarshalText",
		"Secret.String",
		"Text.Format", "Text.GoString", "Text.Len", "Text.LogValue", "Text.MarshalJSON", "Text.MarshalText",
		"Text.String",
	}
	if !slices.Equal(methods, want) {
		t.Errorf("methods %q, want %q", methods, want)
	}
}
