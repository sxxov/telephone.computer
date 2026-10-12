package mobile

import (
	"bytes"
	"go/format"
	"os"
	"regexp"
	"testing"
)

// scripts/gen-native.ts writes zz_generated.go, and the TS suite checks that
// the committed file matches the contracts. This checks that it is gofmt
// output and marked as generated.
func TestGeneratedBridgeIsMarkedAndFormatted(t *testing.T) {
	source, err := os.ReadFile("zz_generated.go")
	if err != nil {
		t.Fatal(err)
	}
	if !regexp.MustCompile(`^// Code generated .* DO NOT EDIT\.\n`).Match(source) {
		t.Fatal("zz_generated.go lacks the generated-code header")
	}
	formatted, err := format.Source(source)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(formatted, source) {
		t.Fatal("zz_generated.go is not gofmt output; fix scripts/gen-native-go.ts")
	}
}
