package replay

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"flag"
	"os"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
)

var update = flag.Bool("update", false, "rewrite the golden files in testdata")

var (
	testKey  = []byte("replay test key, not a real one")
	testBase = time.Date(2026, time.March, 1, 0, 0, 0, 0, time.UTC)
)

// fillDepth is how deep the generator nests messages: a message, its
// messages, and theirs. Every message type is also filled on its own, so
// depth limits nothing that a test would miss.
const fillDepth = 2

// filledValues is every type a recording holds, and every protobuf message
// reachable from one, each with every field set in the given shape.
func filledValues(t *testing.T, shape fillShape) (*filler, []any) {
	t.Helper()
	f := newFiller(shape, fillDepth)
	var values []any
	for _, recorded := range whatsAppTypes {
		values = append(values, f.value(reflect.TypeOf(recorded), "", "", 0).Interface())
	}
	for _, descriptor := range reachableMessages() {
		found, err := protoregistry.GlobalTypes.FindMessageByName(descriptor.FullName())
		if err != nil {
			t.Fatalf("%s: %v", descriptor.FullName(), err)
		}
		message := found.New()
		f.message(message, 0)
		values = append(values, message.Interface())
	}
	return f, values
}

// reachableMessages lists every message type a recorded value can hold.
func reachableMessages() []protoreflect.MessageDescriptor {
	seen := map[protoreflect.FullName]protoreflect.MessageDescriptor{}
	var visitMessage func(protoreflect.MessageDescriptor)
	visitMessage = func(descriptor protoreflect.MessageDescriptor) {
		if _, ok := seen[descriptor.FullName()]; ok || descriptor.IsMapEntry() {
			return
		}
		seen[descriptor.FullName()] = descriptor
		fields := descriptor.Fields()
		for i := range fields.Len() {
			if fields.Get(i).Message() != nil {
				visitMessage(fields.Get(i).Message())
			}
			if fields.Get(i).IsMap() && fields.Get(i).MapValue().Message() != nil {
				visitMessage(fields.Get(i).MapValue().Message())
			}
		}
	}
	visited := map[reflect.Type]bool{}
	var visitType func(reflect.Type)
	visitType = func(t reflect.Type) {
		if visited[t] {
			return
		}
		visited[t] = true
		if isGeneratedMessage(t) {
			visitMessage(reflect.Zero(t).Interface().(proto.Message).ProtoReflect().Descriptor())
			return
		}
		switch t.Kind() {
		case reflect.Pointer, reflect.Slice, reflect.Array, reflect.Map:
			visitType(t.Elem())
		case reflect.Struct:
			for i := range t.NumField() {
				visitType(t.Field(i).Type)
			}
		}
	}
	for _, recorded := range whatsAppTypes {
		visitType(reflect.TypeOf(recorded))
	}
	out := make([]protoreflect.MessageDescriptor, 0, len(seen))
	for _, descriptor := range seen {
		out = append(out, descriptor)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].FullName() < out[j].FullName() })
	return out
}

// scrubAll scrubs and encodes each value as a recording line would.
func scrubAll(t *testing.T, scrubber *Scrubber, values []any) string {
	t.Helper()
	var out bytes.Buffer
	for _, value := range values {
		tree, err := encode(reflect.ValueOf(scrubber.Scrub(value)))
		if err != nil {
			t.Fatalf("encode %T: %v", value, err)
		}
		line, err := marshalLine(Line{Version: FormatVersion, Kind: KindEvent, Type: typeTag(value), Value: tree})
		if err != nil {
			t.Fatal(err)
		}
		out.Write(line)
	}
	return out.String()
}

var alphanumericRun = regexp.MustCompile(`[\p{L}\p{N}]+`)

// tokens are the output's maximal runs of letters and digits.
func tokens(out string) map[string]bool {
	found := map[string]bool{}
	for _, token := range alphanumericRun.FindAllString(out, -1) {
		found[token] = true
	}
	return found
}

// keptPaths are the fields the scrubber passed through verbatim.
func keptPaths(report map[string]int) map[string]bool {
	kept := map[string]bool{}
	for entry := range report {
		rule, path, _ := strings.Cut(entry, " ")
		if rule == string(keepToken) || rule == string(keepMIME) || rule == string(keepEmoji) {
			kept[path] = true
		}
	}
	return kept
}

var (
	rfc3339    = regexp.MustCompile(`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z`)
	decimalRun = regexp.MustCompile(`[0-9.]+`)
)

// Every string, byte slice, JID, time and float in every field of every type
// a recording holds is planted with a unique value; after a scrub, none of
// them may be found in the output, in any encoding, except a token in a field
// the kept-fields golden lists. JIDs and key material may not survive at all.
func TestScrubLeavesNoPlantedIdentifierKeyOrContent(t *testing.T) {
	t.Parallel()
	for _, shape := range []fillShape{shapeToken, shapeJID, shapeText} {
		f, values := filledValues(t, shape)
		scrubber := NewScrubber(testKey, testBase)
		out := scrubAll(t, scrubber, values)
		found := tokens(out)
		kept := keptPaths(scrubber.Report())
		for planted, path := range f.planted {
			for _, word := range alphanumericRun.FindAllString(planted, -1) {
				// Planted words all carry a digit; words without one are a
				// JID's server or the filler sentence, which are structure.
				if strings.ContainsAny(word, "0123456789") && found[word] && !kept[path] {
					t.Errorf("shape %d: %q of %q survived from %s", shape, word, planted, path)
				}
			}
		}
		for _, user := range f.users {
			if found[user] {
				t.Errorf("shape %d: JID user %s survived", shape, user)
			}
		}
		assertNoSecret(t, shape, f.secrets, found)
		assertNoneMatch(t, "absolute time", f.times, rfc3339.FindAllString(out, -1), found)
		assertNoneMatch(t, "float", f.floats, decimalRun.FindAllString(out, -1), nil)
	}
}

// assertNoSecret checks each planted byte slice in every form an encoder
// could give it: raw, base64 and hex.
func assertNoSecret(t *testing.T, shape fillShape, secrets [][]byte, found map[string]bool) {
	t.Helper()
	for _, secret := range secrets {
		forms := []string{string(secret), base64.StdEncoding.EncodeToString(secret), hex.EncodeToString(secret)}
		for _, form := range forms {
			for _, run := range alphanumericRun.FindAllString(form, -1) {
				if len(run) >= 12 && found[run] {
					t.Errorf("shape %d: key material %q survived as %q", shape, secret, run)
				}
			}
		}
	}
}

// assertNoneMatch fails when an output candidate (or token) is a planted value.
func assertNoneMatch(t *testing.T, what string, planted, candidates []string, found map[string]bool) {
	t.Helper()
	set := map[string]bool{}
	for _, candidate := range candidates {
		set[candidate] = true
	}
	for _, value := range planted {
		if set[value] || found[value] {
			t.Errorf("%s %s survived", what, value)
		}
	}
}

// The fields the scrubber keeps verbatim are a reviewed list. A change to
// the rules that keeps a new field fails here until the golden is updated
// (go test -run KeptFields -update) and its diff is reviewed.
func TestScrubKeepsOnlyTheReviewedFields(t *testing.T) {
	t.Parallel()
	_, values := filledValues(t, shapeToken)
	scrubber := NewScrubber(testKey, testBase)
	scrubAll(t, scrubber, values)
	var kept []string
	for path := range keptPaths(scrubber.Report()) {
		kept = append(kept, path)
	}
	sort.Strings(kept)
	compareGolden(t, "testdata/kept-fields.golden", []byte(strings.Join(kept, "\n")+"\n"))
}

func TestScrubIsDeterministicForAKeyAndDiffersAcrossKeys(t *testing.T) {
	t.Parallel()
	_, values := filledValues(t, shapeText)
	first := scrubAll(t, NewScrubber(testKey, testBase), values)
	second := scrubAll(t, NewScrubber(testKey, testBase), values)
	other := scrubAll(t, NewScrubber([]byte("another recording's key"), testBase), values)
	if first != second {
		t.Fatal("the same key, base and input gave two different outputs")
	}
	if first == other {
		t.Fatal("two keys gave the same output: the mapping does not depend on the key")
	}
}

// A scrubbed value encodes, decodes into its own type and encodes again to
// the same bytes, so a player can hand it to whatsmeow's types.
func TestScrubbedValuesRoundTripThroughTheCodec(t *testing.T) {
	t.Parallel()
	_, values := filledValues(t, shapeText)
	scrubber := NewScrubber(testKey, testBase)
	for _, value := range values {
		scrubbed := reflect.ValueOf(scrubber.Scrub(value))
		first, err := encode(scrubbed)
		if err != nil {
			t.Fatalf("encode %T: %v", value, err)
		}
		raw, err := marshalLine(Line{Value: first})
		if err != nil {
			t.Fatal(err)
		}
		parsed, err := parseJSON(raw)
		if err != nil {
			t.Fatal(err)
		}
		decoded, err := decode(scrubbed.Type(), parsed.(map[string]any)["value"])
		if err != nil {
			t.Fatalf("decode %T: %v", value, err)
		}
		second, err := encode(decoded)
		if err != nil {
			t.Fatal(err)
		}
		again, _ := marshalLine(Line{Value: second})
		if !bytes.Equal(raw, again) {
			t.Fatalf("%T changed through the codec:\n%s\n%s", value, raw, again)
		}
	}
}

// compareGolden compares got with the golden file, or rewrites it with -update.
func compareGolden(t *testing.T, path string, got []byte) {
	t.Helper()
	if *update {
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v (run with -update to create it)", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("%s differs from the output; review the change, then run with -update:\n%s", path, got)
	}
}
