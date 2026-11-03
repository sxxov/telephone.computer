package api

import "reflect"

// text has sensitive.Text's shape: content behind an unexported closure.
type text struct{ reveal func() string }

// Peek is the security review's bypass: plain reflect, no unsafe import, calls the hidden closure.
func Peek(t text) string {
	field := reflect.ValueOf(&t).Elem().Field(0)
	pointer := field.Addr().UnsafePointer()                   // want `\(reflect.Value\).UnsafePointer reaches past unexported fields`
	reveal := reflect.NewAt(field.Type(), pointer).Elem()      // want `reflect.NewAt reaches past unexported fields`
	_ = field.UnsafeAddr()                                     // want `\(reflect.Value\).UnsafeAddr reaches past unexported fields`
	newAt := reflect.NewAt                                     // want `reflect.NewAt reaches past unexported fields`
	_ = newAt
	return reveal.Interface().(func() string)()
}

// Kind is fine: reflection that reads types, or exported fields, cannot reach the closure.
func Kind(t text) string { return reflect.TypeOf(t).Field(0).Type.String() }
