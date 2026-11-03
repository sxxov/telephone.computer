package limits

import (
	"reflect"
	"testing"
)

// Tests are first-party code too.
func TestSize(t *testing.T) {
	var n int64
	_ = reflect.ValueOf(&n).Elem().UnsafeAddr() // want `UnsafeAddr reaches past unexported fields`
}
