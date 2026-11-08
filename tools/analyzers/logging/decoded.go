package logging

import (
	"go/ast"
	"go/types"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// What a decoder or a scanner writes: it fills what it is given as an interface with what it reads, so that
// json.Unmarshal(b, &name) makes a logging.Name of a value, as json.Unmarshal(b, &spec) does a connect.Spec, and
// json.Unmarshal(b, &rec) a record whose message is no constant. Reflection writes only exported fields.

// owned are the types whose values are the code's own: what the log keeps as a Name, a procedure or a message.
var owned = map[string]bool{loggingPath + ".Name": true, scope.Connect + ".Spec": true, slogPath + ".Record": true}

// checkConverted reports what node converts to an interface, explicitly or not, through which a callee may write one
// of the owned types.
func (c *checker) checkConverted(node ast.Node, stack []ast.Node) {
	c.converted(node, stack, func(expr ast.Expr, to types.Type) {
		from := c.pass.TypesInfo.TypeOf(expr)
		if from == nil || to == nil || !types.IsInterface(to) {
			return
		}
		if held := writable(from); held != nil {
			c.pass.Reportf(expr.Pos(), "converts %s, which holds a %s, to %s: a decoder or a scanner given it writes "+
				"what it reads there, and a Name, a Spec and a record are the code's own", short(from), short(held),
				short(to))
		}
	})
}

// short writes t with each package by its name, as code here does.
func short(t types.Type) string {
	return types.TypeString(t, func(p *types.Package) string { return p.Name() })
}

// converted calls f with each expression node gives a value of a type, and that type: a call's argument, a
// conversion's operand, an assignment's, a declaration's or a return's value, a literal's element and a sent value.
func (c *checker) converted(node ast.Node, stack []ast.Node, f func(ast.Expr, types.Type)) {
	info := c.pass.TypesInfo
	switch node := node.(type) {
	case *ast.CallExpr:
		if tv, ok := info.Types[node.Fun]; ok && tv.IsType() && len(node.Args) == 1 {
			f(node.Args[0], tv.Type)
			return
		}
		sig, ok := types.Unalias(info.TypeOf(node.Fun)).(*types.Signature)
		if !ok {
			return
		}
		params := sig.Params()
		for i, arg := range node.Args {
			switch {
			case sig.Variadic() && i >= params.Len()-1 && !node.Ellipsis.IsValid():
				if last, ok := params.At(params.Len() - 1).Type().Underlying().(*types.Slice); ok {
					f(arg, last.Elem())
				}
			case i < params.Len():
				f(arg, params.At(i).Type())
			}
		}
	case *ast.AssignStmt:
		if len(node.Lhs) == len(node.Rhs) {
			for i, rhs := range node.Rhs {
				f(rhs, info.TypeOf(node.Lhs[i]))
			}
		}
	case *ast.ValueSpec:
		if node.Type != nil {
			for _, value := range node.Values {
				f(value, info.TypeOf(node.Type))
			}
		}
	case *ast.ReturnStmt:
		if sig := c.enclosing(stack); sig != nil && sig.Results().Len() == len(node.Results) {
			for i, result := range node.Results {
				f(result, sig.Results().At(i).Type())
			}
		}
	case *ast.CompositeLit:
		c.elements(node, f)
	case *ast.SendStmt:
		if ch, ok := info.TypeOf(node.Chan).Underlying().(*types.Chan); ok {
			f(node.Value, ch.Elem())
		}
	}
}

// elements calls f with each of a literal's keys and values, and the type the literal gives it.
func (c *checker) elements(lit *ast.CompositeLit, f func(ast.Expr, types.Type)) {
	t := c.pass.TypesInfo.TypeOf(lit)
	if t == nil {
		return
	}
	for i, elt := range lit.Elts {
		kv, keyed := elt.(*ast.KeyValueExpr)
		value := elt
		if keyed {
			value = kv.Value
		}
		switch u := t.Underlying().(type) {
		case *types.Slice:
			f(value, u.Elem())
		case *types.Array:
			f(value, u.Elem())
		case *types.Map:
			f(kv.Key, u.Key())
			f(value, u.Elem())
		case *types.Struct:
			switch {
			case keyed:
				if key, ok := kv.Key.(*ast.Ident); ok {
					if field, ok := c.pass.TypesInfo.Uses[key].(*types.Var); ok {
						f(value, field.Type())
					}
				}
			case i < u.NumFields():
				f(value, u.Field(i).Type())
			}
		}
	}
}

// enclosing is the signature of the function the innermost node of stack is in, or nil.
func (c *checker) enclosing(stack []ast.Node) *types.Signature {
	for i := len(stack) - 1; i >= 0; i-- {
		switch fn := stack[i].(type) {
		case *ast.FuncLit:
			sig, _ := c.pass.TypesInfo.TypeOf(fn).(*types.Signature)
			return sig
		case *ast.FuncDecl:
			if obj, ok := c.pass.TypesInfo.Defs[fn.Name].(*types.Func); ok {
				return obj.Signature()
			}
			return nil
		}
	}
	return nil
}

// writable is the owned type a callee may write through a value of type t, or nil: t is a pointer, a map or a slice
// whose elements are or hold one (holds).
func writable(t types.Type) types.Type {
	switch t.Underlying().(type) {
	case *types.Pointer, *types.Map, *types.Slice:
		for _, elem := range scope.Elements(t) {
			if held := holds(elem, map[*types.Named]bool{}); held != nil {
				return held
			}
		}
	}
	return nil
}

// holds is the owned type a value of type t is, or holds in an element or an exported or embedded field at any depth,
// or nil.
func holds(t types.Type, seen map[*types.Named]bool) types.Type {
	if named, ok := types.Unalias(t).(*types.Named); ok {
		if owned[names.Full(named.Obj())] {
			return named
		}
		if seen[named] {
			return nil
		}
		seen[named] = true
	}
	switch u := t.Underlying().(type) {
	case *types.Pointer, *types.Slice, *types.Array, *types.Map, *types.Chan:
		for _, elem := range scope.Elements(u) {
			if held := holds(elem, seen); held != nil {
				return held
			}
		}
	case *types.Struct:
		for i := range u.NumFields() {
			if field := u.Field(i); field.Exported() || field.Embedded() {
				if held := holds(field.Type(), seen); held != nil {
					return held
				}
			}
		}
	}
	return nil
}

// checkGenerated reports each logging.Name a generated file names: its generator, such as sqlc with a column
// overridden to one, fills what it types with what it reads.
func (c *checker) checkGenerated(file *ast.File) {
	ast.Inspect(file, func(node ast.Node) bool {
		if id, ok := node.(*ast.Ident); ok {
			if name, ok := c.pass.TypesInfo.Uses[id].(*types.TypeName); ok && names.Full(name) == loggingPath+".Name" {
				c.pass.Reportf(id.Pos(), "a generated file types a value as logging.Name, which its generator fills with "+
					"what it reads: type it as a string, and log a constant Name the code chooses by it")
			}
		}
		return true
	})
}
