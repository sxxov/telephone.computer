package notes

import (
	"testing"

	fixturev1 "telephone.computer/shared/gen/api/fixture/v1"
)

// A test may read and print the fake content it made.
func TestWriting(t *testing.T) {
	n, _ := Writing("hi")
	if n.GetText() != "hi" {
		t.Fatalf("note %v", n)
	}
	_ = &fixturev1.Note{Text: "fake"}
}
