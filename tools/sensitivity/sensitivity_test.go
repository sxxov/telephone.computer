package main

import (
	"slices"
	"strings"
	"sync"
	"testing"

	"google.golang.org/protobuf/types/descriptorpb"
)

// workspace is the repository's buf workspace, built once. Its module tools/sensitivity/testdata declares the real
// (privacy.v1.sensitivity) in two schemas: sensitivity/good, where every field declares one, and sensitivity/bad,
// where none does. Each test checks one by its prefix, so the other also shows the prefix keeps out what it names.
var workspace = sync.OnceValues(func() (*descriptorpb.FileDescriptorSet, error) { return build("../..") })

func schema(t *testing.T) *descriptorpb.FileDescriptorSet {
	t.Helper()
	set, err := workspace()
	if err != nil {
		t.Fatalf("%v (the test needs mise's buf on PATH: run it through mise)", err)
	}
	return set
}

func prefix(fixture string) string { return "sensitivity/" + fixture + "/" }

// check is Check over one fixture's schema.
func check(t *testing.T, fixture string) []Field {
	t.Helper()
	fields, err := Check(schema(t), prefix(fixture))
	if err != nil {
		t.Fatal(err)
	}
	return fields
}

func TestGoodSchemaPasses(t *testing.T) {
	t.Parallel()
	var names []string
	for _, field := range check(t, "good") {
		if field.Level == "" {
			t.Errorf("%s declares no sensitivity, want one", field.Name)
		}
		if len(field.Rules) > 0 {
			t.Errorf("%s reports content rules %v, want none: size bounds and an identifier's rules pass", field.Name,
				field.Rules)
		}
		names = append(names, field.Name+" "+field.Level)
	}
	want := []string{
		"sensitivity.good.v1.Message.Inner.label SENSITIVITY_NONE",
		"sensitivity.good.v1.Message.body SENSITIVITY_CONTENT",
		"sensitivity.good.v1.Message.media SENSITIVITY_CONTENT",
		"sensitivity.good.v1.Message.participant_ids SENSITIVITY_IDENTIFIER",
		"sensitivity.good.v1.Message.counts SENSITIVITY_NONE",
		"sensitivity.good.v1.Message.caption SENSITIVITY_CONTENT",
		"sensitivity.good.v1.Message.reply_text SENSITIVITY_CONTENT",
		"sensitivity.good.v1.Message.lines SENSITIVITY_CONTENT",
		"sensitivity.good.v1.Message.notes SENSITIVITY_CONTENT",
	}
	if !slices.Equal(names, want) {
		t.Fatalf("checked\n%s\nwant\n%s", strings.Join(names, "\n"), strings.Join(want, "\n"))
	}
}

func TestBadSchemaFails(t *testing.T) {
	t.Parallel()
	var missing []string
	for _, field := range check(t, "bad") {
		if field.Level == "" {
			missing = append(missing, field.Name+" ("+field.Kind+")")
		}
	}
	want := []string{
		"sensitivity.bad.v1.Message.Inner.label (string)",
		"sensitivity.bad.v1.Message.body (string)",
		"sensitivity.bad.v1.Message.media (bytes)",
		"sensitivity.bad.v1.Message.participant_ids (string)", // the zero value declares nothing
		"sensitivity.bad.v1.Message.titles (map)",
		"sensitivity.bad.v1.Message.thumbnail (google.protobuf.BytesValue)",
		"sensitivity.bad.v1.Message.extra (google.protobuf.Struct)",
	}
	if !slices.Equal(missing, want) {
		t.Fatalf("missing\n%s\nwant\n%s", strings.Join(missing, "\n"), strings.Join(want, "\n"))
	}
}

func TestContentMayBoundOnlyItsSize(t *testing.T) {
	t.Parallel()
	var rules []string
	for _, field := range check(t, "bad") {
		for _, rule := range field.Rules {
			rules = append(rules, field.Name+" "+rule)
		}
	}
	want := []string{
		"sensitivity.bad.v1.Message.greeting (buf.validate.field).string.prefix", // its max_len passes
		"sensitivity.bad.v1.Message.photo (buf.validate.field).cel",
		"sensitivity.bad.v1.Message.lines (buf.validate.field).repeated.items.string.in",
		"sensitivity.bad.v1.Message.notes (buf.validate.field).map.values",
		"sensitivity.bad.v1.Ruled.text (buf.validate.message).cel",
	}
	if !slices.Equal(rules, want) {
		t.Fatalf("content rules\n%s\nwant\n%s", strings.Join(rules, "\n"), strings.Join(want, "\n"))
	}
}

// A rule may not read content held in another message: a message rule whose fields hold it, however deep (bad's
// Transcript, through page.lines), or a rule on a message-typed field whose type holds it. Good's rules on messages
// that hold no content pass.
func TestRulesMayNotReadContentInOtherMessages(t *testing.T) {
	t.Parallel()
	for fixture, want := range map[string][]string{
		"bad": {
			"sensitivity.bad.v1.Transcript (buf.validate.message).cel sensitivity.bad.v1.Line.text",
			"sensitivity.bad.v1.Transcript.lines (buf.validate.field).repeated.items.cel sensitivity.bad.v1.Line.text",
		},
		"good": nil,
	} {
		reaches, err := Reaching(schema(t), prefix(fixture))
		if err != nil {
			t.Fatal(err)
		}
		var found []string
		for _, r := range reaches {
			found = append(found, r.Name+" "+r.Rule+" "+r.Content)
		}
		if !slices.Equal(found, want) {
			t.Errorf("%s: rules reaching content\n%s\nwant\n%s", fixture, strings.Join(found, "\n"), strings.Join(want, "\n"))
		}
	}
}

// The command's verdict: the bad sample fails naming each field, the good one passes.
func TestReport(t *testing.T) {
	t.Parallel()
	for fixture, want := range map[string]string{
		"bad": "14 fields without a sensitivity, or rules that can read content", "good": "",
	} {
		var out strings.Builder
		err := report(schema(t), prefix(fixture), true, &out)
		if want == "" && err != nil || want != "" && (err == nil || !strings.Contains(err.Error(), want)) {
			t.Errorf("%s: report error = %v, want %q", fixture, err, want)
		}
		body := prefix(fixture) + "v1/api.proto sensitivity." + fixture + ".v1.Message.body"
		if !strings.Contains(out.String(), body) {
			t.Errorf("%s: -verbose printed %q, want every checked field", fixture, out.String())
		}
	}
}
