package notes

import (
	"testing"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

// A test may read and print the fake content it made.
func TestWriting(t *testing.T) {
	r, _ := Writing("hi")
	if r.GetPrinted() != "hi" {
		t.Fatalf("response %v", r)
	}
	_ = &fixturev1.EchoRequest{Text: "fake"}
}
