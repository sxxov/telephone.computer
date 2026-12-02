package written

import "testing"

// An arch test's rule is its package's declarations, test files' included.
var homes = []string{"core/flows"} // want `"core/flows" names a path of ours`

// A test's cases are its own data.
func TestCases(t *testing.T) {
	for _, file := range []string{"core/store/store.go", "server/chats/chats.go"} {
		_ = file
	}
}
