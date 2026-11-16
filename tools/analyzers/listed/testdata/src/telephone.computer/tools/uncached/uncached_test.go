package main

import (
	"testing"

	"telephone.computer/tools/internal/fixture"
)

// A lister of the test's own package is held too.
func TestLoading(t *testing.T) {
	_, _ = Loading(t.Context(), "testdata", nil) // want `name a folder go list reads through fixture.Listed`
	_, _ = Loading(t.Context(), fixture.Listed(t, "testdata"), nil)
}
