package main

import (
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"google.golang.org/protobuf/types/descriptorpb"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/protoset"
)

// workspace is the repository's buf workspace, built once, at the repository's root (fixture.FindRepositoryRoot). Its
// module tools/cmd/sensitivity/testdata declares the real (privacy.v1.sensitivity) in two schemas: sensitivity/good,
// where every field declares one, and sensitivity/bad, where none does. Each test checks one by its prefix, so the
// other also shows the prefix keeps out what it names.
var workspace struct {
	once sync.Once
	set  *descriptorpb.FileDescriptorSet
	err  error
}

// loadSchema returns the workspace's schema. buf reads buf.yaml, buf.lock and the fixtures, not the test, so the test
// stats them, for go test to rerun it when one changes: buf.yaml and buf.lock through fixture.FindOutside, and the
// fixtures by a walk of testdata, whose every folder go test keys on its files' sizes and times.
func loadSchema(t *testing.T) *descriptorpb.FileDescriptorSet {
	t.Helper()
	fixture.FindOutside(t, "buf.yaml")
	fixture.FindOutside(t, "buf.lock")
	if err := filepath.WalkDir("testdata", func(_ string, _ fs.DirEntry, err error) error { return err }); err != nil {
		t.Fatal(err)
	}
	root := fixture.FindRepositoryRoot(t)
	workspace.once.Do(func() { workspace.set, workspace.err = protoset.Build(root) })
	if workspace.err != nil {
		t.Fatalf("%v (the test needs mise's buf on PATH: run it through mise)", workspace.err)
	}
	return workspace.set
}

func formatPrefix(fixture string) string { return "sensitivity/" + fixture + "/" }

// checkFixture is Check over one fixture's schema.
func checkFixture(t *testing.T, fixture string) []Field {
	t.Helper()
	fields, err := Check(loadSchema(t), formatPrefix(fixture))
	if err != nil {
		t.Fatal(err)
	}
	return fields
}

func TestGoodSchemaPasses(t *testing.T) {
	t.Parallel()
	var names []string
	for _, field := range checkFixture(t, "good") {
		if field.Level == "" {
			t.Errorf("%s declares no sensitivity, want one", field.Name)
		}
		if len(field.Rules) > 0 {
			t.Errorf("%s reports content rules %v, want none: size bounds and an identifier's rules pass", field.Name,
				field.Rules)
		}
		if field.Keyed {
			t.Errorf("%s is reported keyed by content, want not: its keys are identifiers", field.Name)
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
		"sensitivity.good.v1.Message.by_label SENSITIVITY_IDENTIFIER",
		"sensitivity.good.v1.Message.token SENSITIVITY_SECRET",
	}
	if !slices.Equal(names, want) {
		t.Fatalf("checked\n%s\nwant\n%s", strings.Join(names, "\n"), strings.Join(want, "\n"))
	}
}

func TestBadSchemaFails(t *testing.T) {
	t.Parallel()
	var missing []string
	for _, field := range checkFixture(t, "bad") {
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
		"sensitivity.bad.v1.Message.nickname (string)",
	}
	if !slices.Equal(missing, want) {
		t.Fatalf("missing\n%s\nwant\n%s", strings.Join(missing, "\n"), strings.Join(want, "\n"))
	}
}

// Content and secrets alike may bound only their size: a test of the value can echo it.
func TestContentAndSecretsMayBoundOnlyTheirSize(t *testing.T) {
	t.Parallel()
	var rules []string
	for _, field := range checkFixture(t, "bad") {
		for _, rule := range field.Rules {
			rules = append(rules, field.Name+" "+rule)
		}
	}
	want := []string{
		"sensitivity.bad.v1.Message.greeting (buf.validate.field).string.prefix", // its max_len passes
		"sensitivity.bad.v1.Message.photo (buf.validate.field).cel",
		"sensitivity.bad.v1.Message.lines (buf.validate.field).repeated.items.string.in",
		"sensitivity.bad.v1.Message.notes (buf.validate.field).map.values",
		"sensitivity.bad.v1.Message.nickname (buf.validate.field).string.pattern", // it declares nothing: content
		"sensitivity.bad.v1.Message.shouted (buf.validate.field).string.<unknown fields>",
		"sensitivity.bad.v1.Message.token (buf.validate.field).string.pattern", // a secret: its max_len passes
		"sensitivity.bad.v1.Ruled.text (buf.validate.message).cel",
	}
	if !slices.Equal(rules, want) {
		t.Fatalf("content and secret rules\n%s\nwant\n%s", strings.Join(rules, "\n"), strings.Join(want, "\n"))
	}
}

// Content may not be a map keyed by text whose values are messages, whatever its rules: a violation inside a value
// is named by its key. Good's identifier keys pass (TestGoodSchemaPasses).
func TestContentIsNotKeyedByTextWithMessageValues(t *testing.T) {
	t.Parallel()
	var keyed []string
	for _, field := range checkFixture(t, "bad") {
		if field.Keyed {
			keyed = append(keyed, field.Name)
		}
	}
	if want := []string{"sensitivity.bad.v1.Message.by_speaker"}; !slices.Equal(keyed, want) {
		t.Fatalf("keyed by content %v, want %v", keyed, want)
	}
}

// A rule may not read content or a secret held in another message: a message rule whose fields hold it, however deep
// (bad's Transcript, through page.lines), or a rule on a message-typed field whose type holds it (Transcript.lines,
// and credential's secret). Good's rules on messages that hold neither pass.
func TestRulesMayNotReadContentInOtherMessages(t *testing.T) {
	t.Parallel()
	for fixture, want := range map[string][]string{
		"bad": {
			"sensitivity.bad.v1.Transcript (buf.validate.message).cel sensitivity.bad.v1.Line.text",
			"sensitivity.bad.v1.Transcript.lines (buf.validate.field).repeated.items.cel sensitivity.bad.v1.Line.text",
			"sensitivity.bad.v1.Transcript.quoted (buf.validate.field).repeated.<unknown fields> sensitivity.bad.v1.Line.text",
			"sensitivity.bad.v1.Transcript.credential (buf.validate.field).cel sensitivity.bad.v1.Credential.token secret",
		},
		"good": nil,
	} {
		reaches, err := FindReaching(loadSchema(t), formatPrefix(fixture))
		if err != nil {
			t.Fatal(err)
		}
		var found []string
		for _, r := range reaches {
			reach := r.Name + " " + r.Rule + " " + r.Withheld
			if r.Secret {
				reach += " secret"
			}
			found = append(found, reach)
		}
		if !slices.Equal(found, want) {
			t.Errorf("%s: rules reaching content or a secret\n%s\nwant\n%s", fixture, strings.Join(found, "\n"),
				strings.Join(want, "\n"))
		}
	}
}

// Some shapes are refused whatever a field declares: content or a secret that holds no text, and any message from
// outside the API but a Timestamp, as a field, repeated, or as a map's values: those that hold a value of any shape,
// the wrappers, and a type no list names. Good's optional scalar, its numbers, its messages and its Timestamp pass.
func TestShapesTheAPIRefuses(t *testing.T) {
	t.Parallel()
	for fixture, want := range map[string][]string{
		"bad": {
			"sensitivity.bad.v1.Message.thumbnail holds google.protobuf.BytesValue",
			"sensitivity.bad.v1.Message.extra holds google.protobuf.Struct",
			"sensitivity.bad.v1.Message.count declares SENSITIVITY_CONTENT but holds no text (int64)",
			"sensitivity.bad.v1.Message.line declares SENSITIVITY_CONTENT but holds no text (sensitivity.bad.v1.Line)",
			"sensitivity.bad.v1.Message.attachment holds google.protobuf.Any",
			"sensitivity.bad.v1.Message.values holds google.protobuf.Value",
			"sensitivity.bad.v1.Message.lists holds google.protobuf.ListValue",
			"sensitivity.bad.v1.Message.limit holds google.protobuf.Int64Value",
			"sensitivity.bad.v1.Message.wait holds google.protobuf.Duration",
			"sensitivity.bad.v1.Message.pin declares SENSITIVITY_SECRET but holds no text (uint64)",
		},
		"good": nil,
	} {
		shapes, err := ListShapes(loadSchema(t), formatPrefix(fixture))
		if err != nil {
			t.Fatal(err)
		}
		var found []string
		for _, s := range shapes {
			found = append(found, s.Name+" "+strings.SplitN(s.Why, ":", 2)[0])
		}
		if !slices.Equal(found, want) {
			t.Errorf("%s: refused shapes\n%s\nwant\n%s", fixture, strings.Join(found, "\n"), strings.Join(want, "\n"))
		}
	}
}

// The server's own types hold no content or secret, however deep: queued's messages that hold one by a field of
// their own, through another file's message, or by a message field declared content are refused, and so is a value
// of any shape, whatever its field declares. Identifiers, a message of them and an instant pass, and an empty prefix
// names no file.
func TestTheServersOwnTypesHoldNoContentOrSecret(t *testing.T) {
	t.Parallel()
	queued, err := ListQueued(loadSchema(t), formatPrefix("queued"))
	if err != nil {
		t.Fatal(err)
	}
	var found []string
	for _, q := range queued {
		found = append(found, q.Name+" "+q.Field+": "+q.Why)
	}
	want := []string{
		"sensitivity.queued.v1.Text sensitivity.queued.v1.Text.body: content",
		"sensitivity.queued.v1.Credential sensitivity.queued.v1.Credential.token: a secret",
		"sensitivity.queued.v1.Imported sensitivity.good.v1.Message.body: content",
		"sensitivity.queued.v1.Declared sensitivity.queued.v1.Declared.plain: content",
		"sensitivity.queued.v1.Anything sensitivity.queued.v1.Anything.value: a google.protobuf.Any, which holds a " +
			"value of any shape",
	}
	if !slices.Equal(found, want) {
		t.Errorf("refused as queued\n%s\nwant\n%s", strings.Join(found, "\n"), strings.Join(want, "\n"))
	}
	if none, err := ListQueued(loadSchema(t), ""); err != nil || len(none) > 0 {
		t.Errorf("an empty prefix refused %d messages (%v), want none", len(none), err)
	}
}

// The command's verdict: the bad sample fails naming each field and each shape, the good one passes, and the two
// checked together fail on the bad one's fields, as the command checks the server's and the core's trees together.
// The first fixture plays the server API, whose shapes alone are checked; checked as the server's own types, the good
// one fails on its content and secret.
func TestReport(t *testing.T) {
	t.Parallel()
	const fail = " fields without a sensitivity, rules or shapes that can echo content or a secret, or content or " +
		"secrets the server would queue"
	for name, tc := range map[string]struct{ fixtures, queued, want string }{
		"bad":                    {"bad", "", "31" + fail},
		"good":                   {"good", "", ""},
		"good bad":               {"good bad", "", "21" + fail},
		"good, queued":           {"good", formatPrefix("good"), "1" + fail},
		"good, queued elsewhere": {"good", "elsewhere/", ""},
	} {
		var prefixes []string
		for _, fixture := range strings.Fields(tc.fixtures) {
			prefixes = append(prefixes, formatPrefix(fixture))
		}
		var out strings.Builder
		err := reportSchema(loadSchema(t), prefixes, prefixes[0], tc.queued, true, &out)
		if tc.want == "" && err != nil || tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
			t.Errorf("%s: reportSchema error = %v, want %q", name, err, tc.want)
		}
		for _, fixture := range strings.Fields(tc.fixtures) {
			body := formatPrefix(fixture) + "v1/api.proto sensitivity." + fixture + ".v1.Message.body"
			if !strings.Contains(out.String(), body) {
				t.Errorf("%s: -verbose printed %q, want every checked field", name, out.String())
			}
		}
	}
}
