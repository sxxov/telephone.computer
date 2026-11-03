package main

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// Each fixture is a buf module with the option's shape (options/v1), a server API (api/v1) and a core API (core/v1).
func check(t *testing.T, fixture string) ([]Field, error) {
	t.Helper()
	set, err := build(filepath.Join("testdata", fixture))
	if err != nil {
		t.Fatalf("%v (the test needs mise's buf on PATH: run it through mise)", err)
	}
	return Check(set, "api/")
}

func TestGoodSchemaPasses(t *testing.T) {
	fields, err := check(t, "good")
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, field := range fields {
		if field.Level == "" {
			t.Errorf("%s declares no sensitivity, want one", field.Name)
		}
		names = append(names, field.Name+" "+field.Level)
	}
	want := []string{
		"api.v1.Message.Inner.label SENSITIVITY_NONE",
		"api.v1.Message.body SENSITIVITY_CONTENT",
		"api.v1.Message.media SENSITIVITY_CONTENT",
		"api.v1.Message.participant_ids SENSITIVITY_IDENTIFIER",
		"api.v1.Message.counts SENSITIVITY_NONE",
		"api.v1.Message.caption SENSITIVITY_CONTENT",
		"api.v1.Message.reply_text SENSITIVITY_CONTENT",
	}
	if !slices.Equal(names, want) {
		t.Fatalf("checked\n%s\nwant\n%s", strings.Join(names, "\n"), strings.Join(want, "\n"))
	}
}

func TestBadSchemaFails(t *testing.T) {
	fields, err := check(t, "bad")
	if err != nil {
		t.Fatal(err)
	}
	var missing []string
	for _, field := range fields {
		if field.Level == "" {
			missing = append(missing, field.Name+" ("+field.Kind+")")
		}
	}
	want := []string{
		"api.v1.Message.Inner.label (string)",
		"api.v1.Message.body (string)",
		"api.v1.Message.media (bytes)",
		"api.v1.Message.participant_ids (string)", // the zero value declares nothing
		"api.v1.Message.titles (map)",
		"api.v1.Message.thumbnail (google.protobuf.BytesValue)",
		"api.v1.Message.extra (google.protobuf.Struct)",
	}
	if !slices.Equal(missing, want) {
		t.Fatalf("missing\n%s\nwant\n%s", strings.Join(missing, "\n"), strings.Join(want, "\n"))
	}
}

// The command's verdict: the bad sample fails naming each field, the good one passes.
func TestReport(t *testing.T) {
	for fixture, want := range map[string]string{"bad": "7 fields without a sensitivity", "good": ""} {
		set, err := build(filepath.Join("testdata", fixture))
		if err != nil {
			t.Fatal(err)
		}
		var out strings.Builder
		err = report(set, "api/", true, &out)
		if want == "" && err != nil || want != "" && (err == nil || !strings.Contains(err.Error(), want)) {
			t.Errorf("%s: report error = %v, want %q", fixture, err, want)
		}
		if !strings.Contains(out.String(), "api/v1/api.proto api.v1.Message.body") {
			t.Errorf("%s: -verbose printed %q, want every checked field", fixture, out.String())
		}
	}
}

func TestNoOptionFails(t *testing.T) {
	if _, err := check(t, "nooption"); err == nil || !strings.Contains(err.Error(), "declares no sensitivity") {
		t.Fatalf("Check error = %v, want one naming the missing option", err)
	}
}
