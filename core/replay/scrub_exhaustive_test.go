package replay

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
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

	"telephone.computer/shared/goldentest"
)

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
func filledValues(shape fillShape) (*planter, []any, error) {
	f := newPlanter(shape, fillDepth)
	var values []any
	for _, recorded := range whatsAppTypes {
		values = append(values, f.value(reflect.TypeOf(recorded), field{index: -1}, 0).Interface())
	}
	for _, descriptor := range reachableMessages() {
		found, err := protoregistry.GlobalTypes.FindMessageByName(descriptor.FullName())
		if err != nil {
			return nil, nil, fmt.Errorf("%s: %w", descriptor.FullName(), err)
		}
		message := found.New()
		f.message(message, 0)
		values = append(values, message.Interface())
	}
	return f, values, nil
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
		case reflect.Invalid, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
			reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr,
			reflect.Float32, reflect.Float64, reflect.Complex64, reflect.Complex128, reflect.Chan, reflect.Func,
			reflect.String, reflect.UnsafePointer:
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
func scrubAll(scrubber *Scrubber, values []any) (string, error) {
	var out bytes.Buffer
	for _, value := range values {
		tree, err := encode(reflect.ValueOf(scrubber.Scrub(value)))
		if err != nil {
			return "", fmt.Errorf("encode %T: %w", value, err)
		}
		line, err := marshalLine(Line{Version: FormatVersion, Kind: KindEvent, Type: typeTag(value), Value: tree})
		if err != nil {
			return "", err
		}
		out.Write(line)
	}
	return out.String(), nil
}

// filledAndScrubbed is every recorded type filled in shape (filledValues), and the output of scrubbing it all with
// scrubber.
func filledAndScrubbed(shape fillShape, scrubber *Scrubber) (*planter, string, error) {
	f, values, err := filledValues(shape)
	if err != nil {
		return nil, "", err
	}
	out, err := scrubAll(scrubber, values)
	return f, out, err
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
	return pathSet(ReviewReport(report).Kept)
}

// sizePaths are the integer fields it kept a time-sized value in.
func sizePaths(report map[string]int) map[string]bool {
	return pathSet(ReviewReport(report).Sizes)
}

func pathSet(counts map[string]int) map[string]bool {
	set := make(map[string]bool, len(counts))
	for path := range counts {
		set[path] = true
	}
	return set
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
		scrubber := NewScrubber(testKey, testBase)
		f, out, err := filledAndScrubbed(shape, scrubber)
		if err != nil {
			t.Fatal(err)
		}
		found := tokens(out)
		kept := keptPaths(scrubber.Report())
		sizes := sizePaths(scrubber.Report())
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
		for _, survivor := range survivingSecrets(f.secrets, found) {
			t.Errorf("shape %d: key material survived as %q", shape, survivor)
		}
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
	scrubber := NewScrubber(testKey, testBase)
	f, _, err := filledAndScrubbed(shapeToken, scrubber)
	if err != nil {
		t.Fatal(err)
	}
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

// survivingSecrets are the runs of the planted byte slices found in the output, in every form an encoder could give
// them: raw, base64 and hex.
func survivingSecrets(secrets [][]byte, found map[string]bool) []string {
	var survivors []string
	for _, secret := range secrets {
		forms := []string{string(secret), base64.StdEncoding.EncodeToString(secret), hex.EncodeToString(secret)}
		for _, form := range forms {
			for _, run := range alphanumericRun.FindAllString(form, -1) {
				if len(run) >= 12 && found[run] {
					survivors = append(survivors, run)
				}
			}
		}
	}
	return survivors
}

// The fields the scrubber keeps a string verbatim in, and the integer fields
// it keeps a time-sized value in, are reviewed lists; the review reads them
// too. A rule change that keeps a new field fails here until the list is
// updated (go test -run ReviewedFields -update) and its diff is reviewed.
func TestScrubKeepsOnlyTheReviewedFields(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	if _, _, err := filledAndScrubbed(shapeToken, scrubber); err != nil {
		t.Fatal(err)
	}
	goldentest.Check(t, "testdata/kept-fields.golden", sortedLines(keptPaths(scrubber.Report())))
	sizes := sizeFieldPaths()
	goldentest.Check(t, "testdata/size-fields.golden", sortedLines(sizes))
	for path := range sizePaths(scrubber.Report()) {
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
		if limit != 0 && integerRule(at, seconds, limit) == keepSize {
			found[at.path] = true
		}
	}
	for _, descriptor := range reachableMessages() {
		fields := descriptor.Fields()
		for i := range fields.Len() {
			fd := fields.Get(i)
			at := field{path: string(fd.FullName()), name: string(fd.Name()), index: -1}
			if !fd.IsMap() {
				note(at, protoLimit(fd.Kind()))
				continue
			}
			key, value := mapFields(at)
			note(key, protoLimit(fd.MapKey().Kind()))
			note(value, protoLimit(fd.MapValue().Kind()))
		}
	}
	visited := map[reflect.Type]bool{}
	var visit func(reflect.Type, field)
	visit = func(t reflect.Type, at field) {
		switch {
		case t == timeType || t == durationType || t == jidType || isGeneratedMessage(t):
		case integerLimit(t) != 0:
			note(at, integerLimit(t))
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

func sortedLines(set map[string]bool) []byte {
	lines := make([]string, 0, len(set))
	for line := range set {
		lines = append(lines, line)
	}
	sort.Strings(lines)
	return []byte(strings.Join(lines, "\n") + "\n")
}

// A phone number planted in every integer field of 32 bits or more survives the scrub only in a field the reviewed
// structure list names: a count, a length, a duration or an enumeration, whose value says nothing of a person. An id
// maps and a time rebases, so neither may appear there. A field a whatsmeow bump adds, or a rule change that lets a
// number through, shows up as a diff of the list, which the security engineer reviews.
func TestAPhoneNumberSurvivesOnlyInAReviewedStructureField(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	f, out, err := filledAndScrubbed(shapePhone, scrubber)
	if err != nil {
		t.Fatal(err)
	}
	if len(f.phones) == 0 {
		t.Fatal("no integer field took a phone number")
	}
	found, survived := tokens(out), map[string]bool{}
	for phone, path := range f.phones {
		if found[phone] {
			survived[path] = true
		}
	}
	goldentest.Check(t, "testdata/structure-fields.golden", sortedLines(survived))
}

func TestScrubIsDeterministicForAKeyAndDiffersAcrossKeys(t *testing.T) {
	t.Parallel()
	_, values, err := filledValues(shapeText)
	if err != nil {
		t.Fatal(err)
	}
	first, firstErr := scrubAll(NewScrubber(testKey, testBase), values)
	second, secondErr := scrubAll(NewScrubber(testKey, testBase), values)
	other, otherErr := scrubAll(NewScrubber([]byte("another recording's key"), testBase), values)
	if err := errors.Join(firstErr, secondErr, otherErr); err != nil {
		t.Fatal(err)
	}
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
		_, values, err := filledValues(shape)
		if err != nil {
			t.Fatal(err)
		}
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
