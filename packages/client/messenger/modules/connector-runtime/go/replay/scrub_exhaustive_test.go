package replay

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"flag"
	"math"
	"os"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
)

var update = flag.Bool("update", false, "rewrite the golden files")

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
func filledValues(t *testing.T, shape fillShape) (*planter, []any) {
	t.Helper()
	f := newPlanter(shape, fillDepth)
	var values []any
	for _, recorded := range whatsAppTypes {
		values = append(values, f.value(reflect.TypeOf(recorded), field{index: -1}, 0).Interface())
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

// reachableMessages lists every message type a recorded value can hold,
// through an interface too (FBMessage holds one of several applications).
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
		case reflect.Interface:
			if t != errorType && t.NumMethod() > 0 {
				for _, message := range implementing(t) {
					visitMessage(message.Descriptor())
				}
			}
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

// keptPaths are the fields the scrubber passed a string through verbatim.
func keptPaths(report map[string]int) map[string]bool {
	return pathsNoted(report, keepToken, keepMIME, keepEmoji)
}

// pathsNoted are the fields the report names under any of rules.
func pathsNoted(report map[string]int, rules ...treatment) map[string]bool {
	found := map[string]bool{}
	for entry := range report {
		rule, path, _ := strings.Cut(entry, " ")
		if slices.Contains(rules, treatment(rule)) {
			found[path] = true
		}
	}
	return found
}

// isMarker is a planted word: one with a digit (users, words of the planted
// sentences) or a planted token. Other words are a JID's server or the
// sentences' filler words.
func isMarker(word string) bool {
	return strings.ContainsAny(word, "0123456789") || strings.HasPrefix(word, tokenPrefix)
}

var rfc3339 = regexp.MustCompile(`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z`)

// Every string, byte slice or array, JID, time, float and integer in every
// field of every type a recording holds is planted with a unique value;
// after a scrub, none of them may be found in the output, in any encoding,
// except a token in a field the kept-fields list names and a size in a field
// the size-fields list names. JIDs, key material and floats may not survive
// at all. Every integer of 32 bits or more holds a real time, whatever its
// name, so no rule by name decides what this test checks.
func TestScrubLeavesNoPlantedIdentifierKeyOrContent(t *testing.T) {
	t.Parallel()
	for _, shape := range []fillShape{shapeToken, shapeJID, shapeText} {
		f, values := filledValues(t, shape)
		scrubber := NewScrubber(testKey, testBase)
		out := scrubAll(t, scrubber, values)
		found := tokens(out)
		kept := keptPaths(scrubber.Report())
		sizes := pathsNoted(scrubber.Report(), keepSize)
		for planted, path := range f.planted {
			for _, word := range alphanumericRun.FindAllString(planted, -1) {
				if isMarker(word) && found[word] && !kept[path] {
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
		times := rfc3339.FindAllString(out, -1)
		for planted, path := range f.times {
			if (found[planted] || slices.Contains(times, planted)) && !sizes[path] && !kept[path] {
				t.Errorf("shape %d: the time %s survived from %s", shape, planted, path)
			}
		}
		for _, float := range f.floats {
			if strings.Contains(out, float) {
				t.Errorf("shape %d: the float %s survived", shape, float)
			}
		}
	}
}

// Every field whose rule keeps a value of its form keeps its planted token,
// so the kept-fields list is every field that can keep anything, not only
// those whose plant happened to validate.
func TestEveryKeepRuleKeepsItsPlant(t *testing.T) {
	t.Parallel()
	f, values := filledValues(t, shapeToken)
	scrubber := NewScrubber(testKey, testBase)
	scrubAll(t, scrubber, values)
	kept := keptPaths(scrubber.Report())
	if len(f.keep) == 0 {
		t.Fatal("no field keeps by its rule: the generator planted nothing to check")
	}
	for path := range f.keep {
		if !kept[path] {
			t.Errorf("%s keeps by its rule, but its planted token was not kept", path)
		}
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

// The fields the scrubber keeps a string verbatim in, and the integer fields
// it keeps a time-sized value in, are reviewed lists; the review reads them
// too. A rule change that keeps a new field fails here until the list is
// updated (go test -run ReviewedFields -update) and its diff is reviewed.
func TestScrubKeepsOnlyTheReviewedFields(t *testing.T) {
	t.Parallel()
	_, values := filledValues(t, shapeToken)
	scrubber := NewScrubber(testKey, testBase)
	scrubAll(t, scrubber, values)
	compareGolden(t, "kept-fields.golden", sortedLines(keptPaths(scrubber.Report())))
	sizes := sizeFieldPaths()
	compareGolden(t, "size-fields.golden", sortedLines(sizes))
	for path := range pathsNoted(scrubber.Report(), keepSize) {
		if !sizes[path] {
			t.Errorf("the scrubber kept a size in %s, which the size rule does not name", path)
		}
	}
}

// sizeFieldPaths lists every integer field a recording can hold in which the
// rule keeps a file's size: found by the rule over the fields themselves, so
// the list does not depend on which unit a plant happened to use.
func sizeFieldPaths() map[string]bool {
	seconds := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC).Unix()
	found := map[string]bool{}
	note := func(at field, limit uint64) {
		if integerRule(at, seconds, limit) == keepSize {
			found[at.path] = true
		}
	}
	for _, descriptor := range reachableMessages() {
		fields := descriptor.Fields()
		for i := range fields.Len() {
			fd := fields.Get(i)
			at := field{path: string(fd.FullName()), name: string(fd.Name()), index: -1}
			if !fd.IsMap() {
				if limit, ok := protoLimit(fd); ok {
					note(at, limit)
				}
				continue
			}
			key, value := mapFields(at)
			if limit, ok := protoLimit(fd.MapKey()); ok {
				note(key, limit)
			}
			if limit, ok := protoLimit(fd.MapValue()); ok {
				note(value, limit)
			}
		}
	}
	visited := map[reflect.Type]bool{}
	var visit func(reflect.Type, field)
	visit = func(t reflect.Type, at field) {
		switch {
		case t == timeType || t == durationType || t == jidType || isGeneratedMessage(t):
		case t.Kind() >= reflect.Int && t.Kind() <= reflect.Int64:
			note(at, uint64(1)<<(t.Bits()-1)-1)
		case t.Kind() >= reflect.Uint && t.Kind() <= reflect.Uintptr:
			note(at, uint64(math.MaxUint64)>>(64-t.Bits()))
		case t.Kind() == reflect.Pointer || t.Kind() == reflect.Slice || t.Kind() == reflect.Array:
			visit(t.Elem(), at)
		case t.Kind() == reflect.Map:
			visit(t.Elem(), field{path: at.path + "{}", index: -1})
		case t.Kind() == reflect.Struct && !visited[t]:
			visited[t] = true
			for i := range t.NumField() {
				if declared := t.Field(i); declared.IsExported() {
					visit(declared.Type, field{path: t.String() + "." + declared.Name, name: declared.Name, index: -1})
				}
			}
		}
	}
	for _, recorded := range whatsAppTypes {
		visit(reflect.TypeOf(recorded), field{index: -1})
	}
	return found
}

func protoLimit(fd protoreflect.FieldDescriptor) (uint64, bool) {
	switch fd.Kind() {
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return math.MaxInt32, true
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		return math.MaxInt64, true
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return math.MaxUint32, true
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return math.MaxUint64, true
	}
	return 0, false
}

func sortedLines(set map[string]bool) []byte {
	lines := make([]string, 0, len(set))
	for line := range set {
		lines = append(lines, line)
	}
	sort.Strings(lines)
	return []byte(strings.Join(lines, "\n") + "\n")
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
// the same bytes, so a player can hand it to whatsmeow's types; and the
// review finds nothing in it that a scrub cannot have written.
func TestScrubbedValuesRoundTripAndPassTheReview(t *testing.T) {
	t.Parallel()
	for _, shape := range []fillShape{shapeToken, shapeJID, shapeText} {
		_, values := filledValues(t, shape)
		scrubber := NewScrubber(testKey, testBase)
		checks := newAudit()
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
			walker{leaf: checks}.value(decoded.Interface())
		}
		if len(checks.anomalies) > 0 {
			t.Errorf("shape %d: the review flags scrubbed values:\n%s", shape, strings.Join(checks.anomalies, "\n"))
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
