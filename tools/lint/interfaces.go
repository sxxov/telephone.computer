package lint

import (
	"go/types"
	"slices"
)

// Interfaces answers whether an interface chose a method's name, so that no rule asks to rename what an
// implementation cannot. It collects a package's interfaces when first asked, since most packages' names never need
// it.
type Interfaces struct {
	pkg      *types.Package
	byMethod map[string][]*types.Interface
}

func NewInterfaces(pkg *types.Package) *Interfaces { return &Interfaces{pkg: pkg} }

// Declares reports whether an interface the package or its imports declare names fn, or fmt or errors look fn up by
// name. It leaves out a generic receiver, since types.Implements is undefined for a type its parameters leave open.
func (i *Interfaces) Declares(fn *types.Func) bool {
	if isLookedUpByName(fn) {
		return true
	}
	recv := types.Unalias(fn.Signature().Recv().Type())
	if pointer, ok := recv.(*types.Pointer); ok {
		recv = types.Unalias(pointer.Elem())
	}
	named, ok := recv.(*types.Named)
	if !ok || named.TypeParams().Len() > 0 {
		return false
	}
	if i.byMethod == nil {
		i.byMethod = collectInterfaces(i.pkg)
	}
	for _, iface := range i.byMethod[fn.Name()] {
		if types.Implements(named, iface) || types.Implements(types.NewPointer(named), iface) {
			return true
		}
	}
	return false
}

// lookedUpByName are the methods fmt and errors call on any value by name and signature, so a type implements them
// whether or not its package imports either: renaming one would change what fmt prints or errors finds.
var lookedUpByName = map[string][]string{
	"String":   {"func() string"},
	"GoString": {"func() string"},
	"Format":   {"func(fmt.State, rune)"},
	"Unwrap":   {"func() error", "func() []error"},
	"As":       {"func(any) bool", "func(interface{}) bool"},
}

func isLookedUpByName(fn *types.Func) bool {
	sig := fn.Signature()
	unnamed := types.NewSignatureType(nil, nil, nil, stripNames(sig.Params()), stripNames(sig.Results()), sig.Variadic())
	return slices.Contains(lookedUpByName[fn.Name()], types.TypeString(unnamed, (*types.Package).Path))
}

func stripNames(tuple *types.Tuple) *types.Tuple {
	var vars []*types.Var
	for v := range tuple.Variables() {
		vars = append(vars, types.NewParam(v.Pos(), v.Pkg(), "", v.Type()))
	}
	return types.NewTuple(vars...)
}

// collectInterfaces takes an alias of an interface literal too, which is how a package spells out an interface its
// dependency keeps unexported. It leaves out generic interfaces, for which types.Implements is undefined, and an
// import's imports: over this repository those exempted no method that direct imports did not.
func collectInterfaces(pkg *types.Package) map[string][]*types.Interface {
	byMethod := map[string][]*types.Interface{}
	add := func(s *types.Scope) {
		for _, name := range s.Names() {
			typeName, ok := s.Lookup(name).(*types.TypeName)
			if !ok {
				continue
			}
			if named, ok := types.Unalias(typeName.Type()).(*types.Named); ok && named.TypeParams().Len() > 0 {
				continue
			}
			iface, ok := typeName.Type().Underlying().(*types.Interface)
			if !ok || !iface.IsMethodSet() {
				continue
			}
			for method := range iface.Methods() {
				byMethod[method.Name()] = append(byMethod[method.Name()], iface)
			}
		}
	}
	add(types.Universe)
	add(pkg.Scope())
	for _, imported := range pkg.Imports() {
		add(imported.Scope())
	}
	return byMethod
}
