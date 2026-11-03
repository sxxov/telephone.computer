package ingest_test

import (
	"testing"

	"telephone.computer/shared/sensitive"
)

// An external test package belongs to the package it tests, so it may read raw content too.
func TestPrompt(t *testing.T) {
	if sensitive.RevealText(sensitive.NewText("hi")) != "hi" {
		t.Fatal("round trip")
	}
}
