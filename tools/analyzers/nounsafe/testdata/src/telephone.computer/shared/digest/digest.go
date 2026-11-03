// Package digest is shared's. Importing C makes cgo's copy of this file, headed as generated, the file the analyzer
// sees: it is still checked, line for line.
package digest

import (
	"reflect"

	"C" // want `imports C or unsafe`
)

type text struct{ reveal func() string }

func Size() C.int { return 0 }

func Peek(t text) any {
	return reflect.NewAt(reflect.TypeOf(t), nil) // want `reflect.NewAt reaches past unexported fields`
}
