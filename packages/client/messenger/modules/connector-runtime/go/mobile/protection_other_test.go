//go:build !darwin

package mobile

import "testing"

// Data protection classes exist only on Apple file systems.
func protectionClass(*testing.T, string) (int, bool) { return 0, false }

func setProtectionClass(t *testing.T, _ string, _ int) {
	t.Skip("data protection classes need an Apple file system")
}
