package replay

import (
	"errors"
	"fmt"
	"reflect"
	"sort"
	"strconv"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
)

// planter sets every field of a value, so no field escapes a scrubber test.
// Each string, byte slice or array, JID, time, float and integer it writes
// is unique, and it remembers the field each went into, so a test can say
// where a survivor came from. Its shape decides what the strings look like.
// The plants do not follow the scrubber's rules: every integer of 32 bits or
// more holds a real time, whatever its name, or in shapePhone a phone number.
type planter struct {
	shape   fillShape
	counter int
	depth   int
	// planted maps each planted string to its field's path; keep marks the
	// paths whose rule, before validation, keeps a value of its form.
	planted map[string]string
	keep    map[string]bool
	// secrets are the planted bytes; users the planted JID users; times the
	// planted absolute times (decimal or RFC 3339) by path.
	secrets [][]byte
	users   []string
	times   map[string]string
	floats  []string
	// phones are the phone-shaped integers shapePhone planted, by decimal, with their field's path.
	phones map[string]string
}

type fillShape int

const (
	// shapeToken plants strings a keep rule accepts (letters only, so no
	// run of digits fails validation), so every kept field shows itself.
	shapeToken fillShape = iota
	// shapeJID plants JIDs in every string, so no kept field may hold one.
	shapeJID
	// shapeText plants sentences with a mention and a phone number.
	shapeText
	// shapePhone plants tokens, as shapeToken does, and a phone number in every integer of 32 bits or more, so an
	// integer field that keeps one shows itself.
	shapePhone
)

// tokenPrefix starts every planted token, so a test finds them in output.
const tokenPrefix = "Qv"

func newPlanter(shape fillShape, depth int) *planter {
	return &planter{
		shape: shape, depth: depth, planted: map[string]string{}, keep: map[string]bool{}, times: map[string]string{},
		phones: map[string]string{},
	}
}

func (p *planter) next() int {
	p.counter++
	return p.counter
}

// letters spells n in lower-case letters: a unique token with no digits.
func letters(n int) string {
	out := []byte{}
	for ; n > 0; n /= 26 {
		out = append(out, byte('a'+n%26))
	}
	return string(out)
}

// user is a 15-digit number, as long as a LID, so it cannot turn up by chance.
func (p *planter) user() string {
	user := fmt.Sprintf("6019%011d", p.next())
	p.users = append(p.users, user)
	return user
}

func (p *planter) str(at field) string {
	var value string
	switch p.shape {
	case shapeJID:
		value = p.user() + "@s.whatsapp.net"
	case shapeText:
		value = fmt.Sprintf("Quokka%d tells @%s the code Zebra%d", p.next(), p.user(), p.next())
	case shapeToken, shapePhone:
		fallthrough
	default:
		value = p.token(at)
	}
	p.planted[value] = at.path
	if rule := fieldRule(at, value); rule == keepToken || rule == keepMIME || rule == keepEmoji {
		p.keep[at.path] = true
	}
	return value
}

func (p *planter) token(at field) string {
	switch fieldRule(at, "") {
	case keepToken:
	case keepMIME:
		return "image/x-qv" + letters(p.next())
	case keepEmoji:
		if at.path == "WAWebProtobufsE2E.ReactionMessage.text" {
			return "\U0001F44D"
		}
		return "\U0001F643\u200d\U0001F525"
	case emojiFiller, mapJID, mapID, mapName, mapSecret, fillText, rebaseTime, keepSize, zeroValue, dropValue,
		nestedSync, errorKind:
		fallthrough
	default:
		if isTimestampName(at.name) {
			return p.unix(at.path, 0)
		}
	}
	return tokenPrefix + letters(p.next()) + "Zx"
}

func (p *planter) bytes(n int) []byte {
	value := []byte(fmt.Sprintf("secret-%06d-0123456789abcdef", p.next()))
	if n > 0 {
		value = append(value, make([]byte, max(n-len(value), 0))...)[:n]
	}
	p.secrets = append(p.secrets, value)
	return value
}

// unix plants a real time at path: in seconds, milliseconds, microseconds or
// nanoseconds by turns (unit 0 to 3), as a decimal string.
func (p *planter) unix(path string, unit int) string {
	at := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC).Add(time.Duration(p.next()) * time.Minute)
	value := []int64{at.Unix(), at.UnixMilli(), at.UnixMicro(), at.UnixNano()}[unit]
	decimal := strconv.FormatInt(value, 10)
	p.times[decimal] = path
	p.times[at.Format(time.RFC3339)] = path
	return decimal
}

// integer plants a real time in an integer of 32 bits or more, in a unit
// its type holds, and a small number in anything narrower.
func (p *planter) integer(at field, bits int) int64 {
	if bits < 32 {
		return int64(p.next() % 100)
	}
	if p.shape == shapePhone {
		return p.phone(at, bits)
	}
	unit := 0
	if bits == 64 {
		unit = p.counter % 4
	}
	n, _ := strconv.ParseInt(p.unix(at.path, unit), 10, 64)
	return n
}

// phone plants a unique phone number that fits an integer of bits: a Malaysian mobile number in 64 bits
// (60 19 and seven digits) and a nine-digit national number in 32, below every signed 32-bit limit.
func (p *planter) phone(at field, bits int) int64 {
	decimal := fmt.Sprintf("6019%07d", p.next())
	if bits < 64 {
		decimal = fmt.Sprintf("19%07d", p.next())
	}
	p.phones[decimal] = at.path
	n, _ := strconv.ParseInt(decimal, 10, 64)
	return n
}

// value makes a filled value of type t, for the field at.
func (p *planter) value(t reflect.Type, at field, depth int) reflect.Value {
	switch {
	case t == timeType:
		seconds, _ := strconv.ParseInt(p.unix(at.path, 0), 10, 64)
		return reflect.ValueOf(time.Unix(seconds, 0))
	case t == durationType:
		return reflect.ValueOf(time.Duration(p.next()) * time.Second)
	case t == jidType:
		return reflect.ValueOf(types.NewJID(p.user(), types.HiddenUserServer))
	case t == errorType:
		out := reflect.New(t).Elem()
		out.Set(reflect.ValueOf(errors.New(p.str(at))))
		return out
	case isGeneratedMessage(t):
		message := reflect.New(t.Elem())
		p.message(message.Interface().(proto.Message).ProtoReflect(), depth)
		return message
	}
	return p.kind(t, at, depth)
}

func (p *planter) kind(t reflect.Type, at field, depth int) reflect.Value {
	out := reflect.New(t).Elem()
	switch t.Kind() {
	case reflect.Pointer:
		out.Set(reflect.New(t.Elem()))
		out.Elem().Set(p.value(t.Elem(), at, depth))
	case reflect.Struct:
		for i := range t.NumField() {
			declared := t.Field(i)
			if declared.IsExported() {
				inner := field{path: t.String() + "." + declared.Name, name: declared.Name, index: -1}
				out.Field(i).Set(p.value(declared.Type, inner, depth))
			}
		}
	case reflect.Slice, reflect.Array:
		return p.sequence(t, at, depth)
	case reflect.Map:
		return p.mapping(t, at, depth)
	case reflect.Interface:
		p.iface(out, at, depth)
	case reflect.Invalid, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr, reflect.Float32,
		reflect.Float64, reflect.Complex64, reflect.Complex128, reflect.Chan, reflect.Func, reflect.String,
		reflect.UnsafePointer:
		fallthrough
	default:
		return p.scalar(t, at)
	}
	return out
}

func (p *planter) sequence(t reflect.Type, at field, depth int) reflect.Value {
	if t.Elem().Kind() == reflect.Uint8 {
		if t.Kind() == reflect.Slice {
			return reflect.ValueOf(p.bytes(0)).Convert(t)
		}
		out := reflect.New(t).Elem()
		reflect.Copy(out, reflect.ValueOf(p.bytes(t.Len())))
		return out
	}
	out := reflect.New(t).Elem()
	if t.Kind() == reflect.Slice {
		out = reflect.MakeSlice(t, 2, 2)
	}
	for i := range out.Len() {
		element := at
		element.index = i
		out.Index(i).Set(p.value(t.Elem(), element, depth))
	}
	return out
}

func (p *planter) mapping(t reflect.Type, at field, depth int) reflect.Value {
	if at.path == "binary.Node.Attrs" {
		return reflect.ValueOf(p.attrs(at.path)).Convert(t)
	}
	out := reflect.MakeMap(t)
	key := p.value(t.Key(), field{path: at.path + "{key}", name: at.name, index: -1}, depth)
	name := mapKeyText(key)
	if key.Kind() == reflect.String && validated(keepToken, name) != keepToken {
		name = ""
	}
	out.SetMapIndex(key, p.value(t.Elem(), field{path: at.path + "{}", name: name, index: -1}, depth))
	return out
}

// iface fills an interface: a node's content with bytes, an empty interface
// with a string, and an interface protobuf messages implement (FBMessage's)
// with the first of them.
func (p *planter) iface(out reflect.Value, at field, depth int) {
	switch {
	case at.path == "binary.Node.Content":
		out.Set(reflect.ValueOf(p.bytes(0)))
	case out.Type().NumMethod() == 0:
		out.Set(reflect.ValueOf(p.str(at)))
	case out.Type() != errorType:
		if implementations := implementing(out.Type()); len(implementations) > 0 {
			message := implementations[0].New()
			p.message(message, depth)
			out.Set(reflect.ValueOf(message.Interface()))
		}
	}
}

// implementing lists the registered protobuf messages whose Go type
// implements the interface t, by full name.
func implementing(t reflect.Type) []protoreflect.MessageType {
	var found []protoreflect.MessageType
	protoregistry.GlobalTypes.RangeMessages(func(message protoreflect.MessageType) bool {
		if reflect.TypeOf(message.Zero().Interface()).Implements(t) {
			found = append(found, message)
		}
		return true
	})
	sort.Slice(found, func(i, j int) bool { return found[i].Descriptor().FullName() < found[j].Descriptor().FullName() })
	return found
}

// attrs are a node's attributes as whatsmeow parses them: an id, a JID, a
// time in seconds and a type.
func (p *planter) attrs(path string) waBinary.Attrs {
	entry := path + "{}"
	return waBinary.Attrs{"id": p.str(field{path: entry, name: "id", index: -1}),
		"from": types.NewJID(p.user(), types.DefaultUserServer), "t": p.unix(entry, 0), "type": "text"}
}

func (p *planter) scalar(t reflect.Type, at field) reflect.Value {
	switch t.Kind() {
	case reflect.String:
		at.named = isNamedToken(t)
		return reflect.ValueOf(p.str(at)).Convert(t)
	case reflect.Bool:
		return reflect.ValueOf(true)
	case reflect.Float32, reflect.Float64:
		value := 3.25 + float64(p.next())
		p.floats = append(p.floats, strconv.FormatFloat(value, 'f', -1, 64))
		return reflect.ValueOf(value).Convert(t)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return reflect.ValueOf(p.integer(at, t.Bits())).Convert(t)
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return reflect.ValueOf(uint64(p.integer(at, t.Bits()))).Convert(t)
	case reflect.Invalid, reflect.Uintptr, reflect.Complex64, reflect.Complex128, reflect.Array, reflect.Chan,
		reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice, reflect.Struct,
		reflect.UnsafePointer:
	}
	return reflect.New(t).Elem()
}

// message sets every field of m, nesting messages to the planter's depth.
func (p *planter) message(m protoreflect.Message, depth int) {
	fields := m.Descriptor().Fields()
	for i := range fields.Len() {
		fd := fields.Get(i)
		if isMessageKind(fd) && depth >= p.depth {
			continue
		}
		at := field{path: string(fd.FullName()), name: string(fd.Name()), index: -1}
		switch {
		case fd.IsMap():
			p.protoMap(m, fd, at, depth)
		case fd.IsList():
			list := m.Mutable(fd).List()
			for index := range 2 {
				if isMessageKind(fd) {
					element := list.NewElement()
					p.message(element.Message(), depth+1)
					list.Append(element)
				} else {
					at.index = index
					list.Append(p.protoScalar(fd, at))
				}
			}
		case isMessageKind(fd):
			p.message(m.Mutable(fd).Message(), depth+1)
		default:
			m.Set(fd, p.protoScalar(fd, at))
		}
	}
}

func (p *planter) protoMap(m protoreflect.Message, fd protoreflect.FieldDescriptor, at field, depth int) {
	target := m.Mutable(fd).Map()
	keyField, valueField := mapFields(at)
	key := p.protoScalar(fd.MapKey(), keyField).MapKey()
	if isMessageKind(fd.MapValue()) {
		value := target.NewValue()
		p.message(value.Message(), depth+1)
		target.Set(key, value)
		return
	}
	target.Set(key, p.protoScalar(fd.MapValue(), valueField))
}

func (p *planter) protoScalar(fd protoreflect.FieldDescriptor, at field) protoreflect.Value {
	switch fd.Kind() {
	case protoreflect.StringKind:
		return protoreflect.ValueOfString(p.str(at))
	case protoreflect.BytesKind:
		return protoreflect.ValueOfBytes(p.bytes(0))
	case protoreflect.BoolKind:
		return protoreflect.ValueOfBool(true)
	case protoreflect.EnumKind:
		values := fd.Enum().Values()
		return protoreflect.ValueOfEnum(values.Get(values.Len() - 1).Number())
	case protoreflect.FloatKind:
		p.floats = append(p.floats, strconv.Itoa(p.next())+".25")
		return protoreflect.ValueOfFloat32(float32(p.counter) + 0.25)
	case protoreflect.DoubleKind:
		p.floats = append(p.floats, strconv.Itoa(p.next())+".25")
		return protoreflect.ValueOfFloat64(float64(p.counter) + 0.25)
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return protoreflect.ValueOfInt32(int32(p.integer(at, 32)))
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return protoreflect.ValueOfUint32(uint32(p.integer(at, 32)))
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return protoreflect.ValueOfUint64(uint64(p.integer(at, 64)))
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind, protoreflect.MessageKind,
		protoreflect.GroupKind:
	}
	return protoreflect.ValueOfInt64(p.integer(at, 64))
}
