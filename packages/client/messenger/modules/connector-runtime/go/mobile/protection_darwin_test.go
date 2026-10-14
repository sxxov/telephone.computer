//go:build darwin

package mobile

import (
	"os"
	"syscall"
	"testing"
)

// The data protection fcntl commands of <sys/fcntl.h>. APFS on the macOS
// host keeps per-file classes as iOS does, so a host test can read them.
const (
	fGetProtectionClass = 63
	fSetProtectionClass = 64
)

// protectionClass reads a file's or directory's data protection class; ok is
// false where the volume keeps none.
func protectionClass(t *testing.T, path string) (int, bool) {
	t.Helper()
	file, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	class, _, errno := syscall.Syscall(syscall.SYS_FCNTL, file.Fd(), fGetProtectionClass, 0)
	if errno == syscall.ENOTSUP || errno == syscall.ENOTTY {
		return 0, false
	}
	if errno != 0 {
		t.Fatalf("read protection class of %s: %v", path, errno)
	}
	return int(class), true
}

// setProtectionClass gives path a class, as FileManager's protectionKey
// attribute does on iOS.
func setProtectionClass(t *testing.T, path string, class int) {
	t.Helper()
	file, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if _, _, errno := syscall.Syscall(syscall.SYS_FCNTL, file.Fd(), fSetProtectionClass, uintptr(class)); errno != 0 {
		t.Skipf("the host volume cannot set protection class %d: %v", class, errno)
	}
}
