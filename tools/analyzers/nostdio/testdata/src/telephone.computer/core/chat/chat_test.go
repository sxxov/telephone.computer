package chat

import (
	"fmt"
	"os"
	"testing"
)

// A test may write to standard output and error: it never ships in a bind.
func TestWrites(t *testing.T) {
	_, _ = os.Stderr.WriteString("seen")
	fmt.Println("seen")
}
