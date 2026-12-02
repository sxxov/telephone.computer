package main

import (
	"encoding/base64"
	"fmt"
	"math"
	"strconv"
	"unicode/utf8"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/compiler/protogen"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	"telephone.computer/tools/internal/privacy"
)

// readLimit is the most bytes a request of md can take that its schema allows, encoded as binary (proto.Marshal) or
// as JSON (protojson.Marshal), whichever is larger: every field at the most its protovalidate rules allow. It is the
// call's read limit, so a request that takes more is refused before it is decoded. A JSON string counts 6 bytes a
// rune, protojson's \u00XX for a control character, and each comma the space protojson may add after it. It fails,
// naming the field, on a field no rule bounds: text or bytes with no maximum length, a repeated field with no maximum
// count, a field whose rules are ignored, or a message that holds itself.
//
// A field from a newer schema, which a newer client may send, counts against the limit: the server reads it only as
// far as the bounds of the fields it knows leave room.
func readLimit(md protoreflect.MessageDescriptor) (int, error) {
	s, err := measureMessage(md, map[protoreflect.FullName]bool{})
	if err != nil {
		return 0, err
	}
	if n := max(s.binary, s.json); n <= math.MaxInt32 {
		return int(n), nil
	}
	return 0, fmt.Errorf("%s: its bounds allow more bytes than a read limit holds", md.FullName())
}

// writeServerLimits writes, once per server package, each call's read limit (readLimit): ReadBytesMax, which the server
// and the tests read, and BoundedCalls, each bounded call in turn, and the option that applies it, which every handler
// installs last (writeServerCodecs' withFixed). A call whose request no rule bounds has none, and a comment says why.
func writeServerLimits(g *protogen.GeneratedFile, p *goserverPackage) {
	g.P(formatHeader("//"))
	g.P()
	g.P("package ", p.name)
	g.P()
	g.P("// ReadBytesMax is the most bytes a request of procedure can take that its schema allows, as binary or as JSON,")
	g.P("// and whether the schema bounds it: a call whose request holds a field no rule bounds has none, and reads what")
	g.P("// the options it is served with allow. Its handler reads no more of a request.")
	g.P("func ReadBytesMax(procedure string) (int, bool) {")
	g.P("n, ok := readBytesMax[procedure]")
	g.P("return n, ok")
	g.P("}")
	g.P()
	g.P("// BoundedCalls is each call whose schema bounds its request, by procedure, with its ReadBytesMax, in no order.")
	g.P("func BoundedCalls() ", goIter.Ident("Seq2"), "[string, int] { return ", goMaps.Ident("All"), "(readBytesMax) }")
	g.P()
	g.P("// readBytesMax is each bounded call's limit, from its request's protovalidate rules (tools/cmd/codegen's readLimit).")
	var refuseUnbounded []goserverCall
	for _, c := range p.calls {
		if c.unbounded != nil {
			refuseUnbounded = append(refuseUnbounded, c)
		}
	}
	if len(refuseUnbounded) > 0 {
		g.P("// The calls with none, each with the field no rule bounds:")
		for _, c := range refuseUnbounded {
			g.P("//   - ", c.method, ": ", c.unbounded.Error())
		}
	}
	g.P("var readBytesMax = map[string]int{")
	for _, c := range p.calls {
		if c.unbounded == nil {
			g.P(c.procedure, ": ", c.limit, ",")
		}
	}
	g.P("}")
	g.P()
	g.P("// readLimits gives each call ReadBytesMax as its read limit, where it has one.")
	g.P("var readLimits = ", goConnect.Ident("WithConditionalHandlerOptions"), "(func(spec ", goConnect.Ident("Spec"),
		") []", goConnect.Ident("HandlerOption"), " {")
	g.P("if n, ok := ReadBytesMax(spec.Procedure); ok {")
	g.P("return []", goConnect.Ident("HandlerOption"), "{", goConnect.Ident("WithReadMaxBytes"), "(n)}")
	g.P("}")
	g.P("return nil")
	g.P("})")
}

// size is the most bytes a message, a field or a value takes as binary and as JSON. A field's counts its tag and its
// JSON name; a value's does not. Each is held at tooLarge, past which no read limit holds it anyway, so that no sum
// or product of them overflows.
type size struct{ binary, json int64 }

const tooLarge = math.MaxInt32 + 1

func (s size) clamp() size { return size{min(s.binary, tooLarge), min(s.json, tooLarge)} }

// refuseUnbounded fails fd, which no rule bounds, saying why.
func refuseUnbounded(fd protoreflect.FieldDescriptor, why string) error {
	return fmt.Errorf("%s %s", fd.FullName(), why)
}

// timestampSize is a Timestamp's most: its seconds and nanos as negative varints, each with its tag, and RFC 3339 to
// the nanosecond, quoted.
var timestampSize = size{
	binary: 2 * int64(1+protowire.SizeVarint(math.MaxUint64)),
	json:   int64(len(`"9999-12-31T23:59:59.999999999Z"`)),
}

func measureMessage(md protoreflect.MessageDescriptor, seen map[protoreflect.FullName]bool) (size, error) {
	if md.FullName() == privacy.Timestamp {
		return timestampSize, nil
	}
	if seen[md.FullName()] {
		return size{}, fmt.Errorf("%s holds itself", md.FullName())
	}
	seen[md.FullName()] = true
	defer delete(seen, md.FullName())
	total := size{json: int64(len("{}"))}
	fields := md.Fields()
	for i := range fields.Len() {
		s, err := measureField(fields.Get(i), seen)
		if err != nil {
			return size{}, err
		}
		total.binary += s.binary
		total.json += s.json
		if i > 0 {
			total.json += int64(len(", ")) // a comma, and the space protojson may add after it
		}
	}
	return total.clamp(), nil
}

func measureField(fd protoreflect.FieldDescriptor, seen map[protoreflect.FullName]bool) (size, error) {
	rules, _ := proto.GetExtension(fd.Options(), validate.E_Field).(*validate.FieldRules)
	if rules.GetIgnore() == validate.Ignore_IGNORE_ALWAYS {
		return size{}, refuseUnbounded(fd, "ignores its rules")
	}
	tag := int64(protowire.SizeTag(fd.Number()))
	// The decoder takes either name, so the longer counts, as "name": with its quotes and its colon.
	name := int64(max(len(fd.JSONName()), len(fd.Name())) + len(`"":`))
	if !fd.IsList() {
		v, err := measureValue(fd, rules, seen)
		return size{binary: tag + v.binary, json: name + v.json}.clamp(), err
	}
	if !rules.GetRepeated().HasMaxItems() {
		return size{}, refuseUnbounded(fd, "bounds no count")
	}
	items := int64(min(rules.GetRepeated().GetMaxItems(), tooLarge))
	v, err := measureValue(fd, rules.GetRepeated().GetItems(), seen)
	if err != nil || items == 0 {
		return size{json: name + int64(len("[]"))}, err
	}
	binary := items * (tag + v.binary)
	if isPackable(fd.Kind()) {
		packed := items * v.binary
		binary = max(binary, tag+int64(protowire.SizeVarint(uint64(packed)))+packed)
	}
	json := name + int64(len("[]")) + items*v.json + (items-1)*int64(len(", "))
	return size{binary: binary, json: json}.clamp(), nil
}

// isPackable reports whether a repeated field of kind may be packed: a number, a boolean or an enum.
func isPackable(kind protoreflect.Kind) bool {
	_, scalar := scalarSizes[kind]
	return scalar || kind == protoreflect.EnumKind
}

// measureValue returns the most one value of fd takes under rules: the field's own, or a repeated field's items'.
func measureValue(fd protoreflect.FieldDescriptor, rules *validate.FieldRules, seen map[protoreflect.FullName]bool) (
	size, error,
) {
	if rules.GetIgnore() == validate.Ignore_IGNORE_ALWAYS {
		return size{}, refuseUnbounded(fd, "ignores its items' rules")
	}
	switch kind := fd.Kind(); kind {
	case protoreflect.BoolKind, protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Uint32Kind,
		protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Uint64Kind, protoreflect.Sfixed32Kind,
		protoreflect.Fixed32Kind, protoreflect.FloatKind, protoreflect.Sfixed64Kind, protoreflect.Fixed64Kind,
		protoreflect.DoubleKind:
		return scalarSizes[kind], nil
	case protoreflect.StringKind:
		return measureString(fd, rules.GetString())
	case protoreflect.BytesKind:
		b := rules.GetBytes()
		n := pickLeast(b.HasLen(), b.GetLen(), b.HasMaxLen(), b.GetMaxLen())
		if n == tooLarge {
			return size{}, refuseUnbounded(fd, "bounds no length")
		}
		return measureLengthDelimited(n, int64(len(`""`)+base64.StdEncoding.EncodedLen(int(n)))), nil
	case protoreflect.MessageKind:
		m, err := measureMessage(fd.Message(), seen)
		return measureLengthDelimited(m.binary, max(m.json, int64(len("null")))), err
	case protoreflect.EnumKind:
		longest := 0
		values := fd.Enum().Values()
		for i := range values.Len() {
			longest = max(longest, len(values.Get(i).Name()))
		}
		// An int32, as binary and as a number in JSON for a value this schema lacks; or else a quoted name.
		number := scalarSizes[protoreflect.Int32Kind]
		return size{binary: number.binary, json: max(int64(longest+len(`""`)), number.json)}, nil
	case protoreflect.GroupKind: // proto2's, which no schema here holds: unbounded, as below
	}
	return size{}, refuseUnbounded(fd, "is a "+fd.Kind().String()+", which a server request does not hold")
}

// measureString bounds a string by its rules' rune and byte lengths: as binary, utf8.UTFMax bytes a rune; as JSON, 6. A
// UUID's rule bounds it as both: a UUID is uuidLen ASCII runes.
func measureString(fd protoreflect.FieldDescriptor, s *validate.StringRules) (size, error) {
	runes := pickLeast(s.HasLen(), s.GetLen(), s.HasMaxLen(), s.GetMaxLen())
	bytes := pickLeast(s.HasLenBytes(), s.GetLenBytes(), s.HasMaxBytes(), s.GetMaxBytes())
	if s.GetUuid() {
		runes, bytes = min(runes, uuidLen), min(bytes, uuidLen)
	}
	if runes == tooLarge && bytes == tooLarge {
		return size{}, refuseUnbounded(fd, "bounds no length")
	}
	return measureLengthDelimited(min(utf8.UTFMax*runes, bytes), int64(len(`""`))+6*min(runes, bytes)), nil
}

// uuidLen is the length of the one form protovalidate's string.uuid passes: RFC 4122's, 32 hex digits and 4 hyphens.
const uuidLen = 36

// measureLengthDelimited returns a value of n bytes as binary, after its length, and of json bytes as JSON.
func measureLengthDelimited(n, json int64) size {
	return size{binary: int64(protowire.SizeVarint(uint64(n))) + n, json: json}.clamp()
}

// pickLeast returns the smaller of the two bounds that are set, held at tooLarge, which it is when neither is.
func pickLeast(hasA bool, a uint64, hasB bool, b uint64) int64 {
	n := uint64(tooLarge)
	if hasA {
		n = min(n, a)
	}
	if hasB {
		n = min(n, b)
	}
	return int64(n)
}

// scalarSizes are the most each scalar takes. As binary: a varint at its widest, with a negative int32 sign-extended
// to 64 bits and a sint32 zigzagged, or the fixed width. As JSON: the longest number protojson writes, quoted for a
// 64-bit integer; a float is the shortest that round-trips, so a sign, at most the significant digits its precision
// needs (9 for a float, 17 for a double), a point and the exponent beside them.
var scalarSizes = func() map[protoreflect.Kind]size {
	varint := func(v uint64) int64 { return int64(protowire.SizeVarint(v)) }
	widest := varint(math.MaxUint64)
	fixed32, fixed64 := int64(protowire.SizeFixed32()), int64(protowire.SizeFixed64())
	quoted := int64(len(`""`))
	int32JSON := int64(len(strconv.FormatInt(math.MinInt32, 10)))
	uint32JSON := int64(len(strconv.FormatUint(math.MaxUint32, 10)))
	int64JSON := quoted + int64(len(strconv.FormatInt(math.MinInt64, 10)))
	uint64JSON := quoted + int64(len(strconv.FormatUint(math.MaxUint64, 10)))
	float := func(digits int, exponent string) int64 { return int64(len("-") + digits + len(".") + len(exponent)) }
	return map[protoreflect.Kind]size{
		protoreflect.BoolKind:     {varint(1), int64(len(strconv.FormatBool(false)))},
		protoreflect.Int32Kind:    {widest, int32JSON},
		protoreflect.Sint32Kind:   {varint(protowire.EncodeZigZag(math.MinInt32)), int32JSON},
		protoreflect.Uint32Kind:   {varint(math.MaxUint32), uint32JSON},
		protoreflect.Sfixed32Kind: {fixed32, int32JSON},
		protoreflect.Fixed32Kind:  {fixed32, uint32JSON},
		protoreflect.Int64Kind:    {widest, int64JSON},
		protoreflect.Sint64Kind:   {varint(protowire.EncodeZigZag(math.MinInt64)), int64JSON},
		protoreflect.Uint64Kind:   {widest, uint64JSON},
		protoreflect.Sfixed64Kind: {fixed64, int64JSON},
		protoreflect.Fixed64Kind:  {fixed64, uint64JSON},
		protoreflect.FloatKind:    {fixed32, float(9, "e-38")},
		protoreflect.DoubleKind:   {fixed64, float(17, "e-308")},
	}
}()
