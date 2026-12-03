package lock_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/tools/internal/lock"
)

// Two holders queue: the second waits, told who holds the lock, and gets it once the first releases it.
func TestTwoHoldersQueue(t *testing.T) {
	path := filepath.Join(t.TempDir(), "gate.lock")
	first, err := lock.Acquire(path, "first", nil)
	if err != nil {
		t.Fatal(err)
	}
	told := make(chan string, 1)
	acquired := make(chan *lock.Lock)
	go func() {
		second, err := lock.Acquire(path, "second", func(holder string) { told <- holder })
		if err != nil {
			t.Error(err)
		}
		acquired <- second
	}()
	if holder := <-told; holder != "first" {
		t.Fatalf("the waiter was told %q holds the lock, want first", holder)
	}
	select {
	case <-acquired:
		t.Fatal("the second holder got the lock while the first held it")
	default:
	}
	if err := first.Release(); err != nil {
		t.Fatal(err)
	}
	second := <-acquired
	if data, err := os.ReadFile(path); err != nil || strings.TrimSpace(string(data)) != "second" {
		t.Fatalf("lock file = %q, %v; want the second holder", data, err)
	}
	if err := second.Release(); err != nil {
		t.Fatal(err)
	}
}

func TestHolderNamesTheProcess(t *testing.T) {
	if holder := lock.DescribeHolder(); !strings.HasPrefix(holder, "pid ") {
		t.Fatalf("DescribeHolder = %q", holder)
	}
}
