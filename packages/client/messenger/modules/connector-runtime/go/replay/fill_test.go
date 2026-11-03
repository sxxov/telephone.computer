package replay

import (
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
)

// filler sets every field of a value, so no field escapes a scrubber test.
// Each string, byte slice, JID, time and float it writes is unique, and it
// remembers where it put each, so a test can say which field a survivor came
// from. Its shape decides what the strings look like.
type filler struct {
	shape   fillShape
	counter int
	depth   int
	// planted maps each planted string to the field path it went into.
	planted map[string]string
	// secrets are the planted byte slices; users the planted JID users;
	// times the planted absolute times (RFC 3339 and Unix seconds).
	secrets [][]byte
	users   []string
	times   []string
	floats  []string
}

type fillShape int

const (
	// shapeToken plants strings a token rule would accept, so a kept field
	// shows itself by keeping one.
	shapeToken fillShape = iota
	// shapeJID plants JIDs in every string, so no kept field may hold one.
	shapeJID
	// shapeText plants sentences with a mention and a phone number.
	shapeText
)

func newFiller(shape fillShape, depth int) *filler {
	return &filler{shape: shape, depth: depth, planted: map[string]string{}}
}

func (f *filler) next() int {
	f.counter++
	return f.counter
}

// user is a 15-digit number, as long as a LID, so it cannot turn up by chance.
func (f *filler) user() string {
	user := fmt.Sprintf("6019%011d", f.next())
	f.users = append(f.users, user)
	return user
}

func (f *filler) str(path, name string) string {
	var value string
	switch f.shape {
	case shapeJID:
		value = f.user() + "@s.whatsapp.net"
	case shapeText:
		value = fmt.Sprintf("Quokka%d tells @%s the code Zebra%d", f.next(), f.user(), f.next())
	default:
		value = "Qv" + strconv.Itoa(f.next()) + "Zx"
	}
	if f.shape == shapeToken {
		switch classifyName(name) {
		case keepMIME:
			value = "image/x-qv" + strconv.Itoa(f.next())
		case keepEmoji:
			value = "\U0001F643‍\U0001F525"
		}
		if isTimestampName(name) || path == "WAWebProtobufsE2E.ReactionMessage.text" {
			value = map[bool]string{true: strconv.FormatInt(f.unix(), 10), false: "\U0001F44D"}[isTimestampName(name)]
		}
	}
	f.planted[value] = path
	return value
}

func (f *filler) bytes() []byte {
	value := []byte(fmt.Sprintf("secret-%04d-0123456789abcdef", f.next()))
	f.secrets = append(f.secrets, value)
	return value
}

func (f *filler) unix() int64 {
	at := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC).Add(time.Duration(f.next()) * time.Minute)
	f.times = append(f.times, strconv.FormatInt(at.Unix(), 10), at.Format(time.RFC3339))
	return at.Unix()
}

// value makes a filled value of type t.
func (f *filler) value(t reflect.Type, path, name string, depth int) reflect.Value {
	switch {
	case t == timeType:
		return reflect.ValueOf(time.Unix(f.unix(), 0))
	case t == jidType:
		return reflect.ValueOf(types.NewJID(f.user(), types.HiddenUserServer))
	case t == errorType:
		out := reflect.New(t).Elem()
		out.Set(reflect.ValueOf(errors.New(f.str(path, name))))
		return out
	case isGeneratedMessage(t):
		message := reflect.New(t.Elem())
		f.message(message.Interface().(proto.Message).ProtoReflect(), depth)
		return message
	}
	return f.kind(t, path, name, depth)
}

func (f *filler) kind(t reflect.Type, path, name string, depth int) reflect.Value {
	out := reflect.New(t).Elem()
	switch t.Kind() {
	case reflect.Pointer:
		out.Set(reflect.New(t.Elem()))
		out.Elem().Set(f.value(t.Elem(), path, name, depth))
	case reflect.Struct:
		for i := range t.NumField() {
			declared := t.Field(i)
			if declared.IsExported() {
				out.Field(i).Set(f.value(declared.Type, t.String()+"."+declared.Name, declared.Name, depth))
			}
		}
	case reflect.Slice:
		if t.Elem().Kind() == reflect.Uint8 {
			return reflect.ValueOf(f.bytes()).Convert(t)
		}
		out = reflect.MakeSlice(t, 2, 2)
		for i := range 2 {
			out.Index(i).Set(f.value(t.Elem(), path, name, depth))
		}
	case reflect.Map:
		if path == "binary.Node.Attrs" {
			return reflect.ValueOf(f.attrs(path)).Convert(t)
		}
		out = reflect.MakeMap(t)
		out.SetMapIndex(f.value(t.Key(), path+"{key}", name, depth), f.value(t.Elem(), path+"{}", name, depth))
	case reflect.Interface:
		f.iface(out, path, name)
	default:
		return f.scalar(t, path, name)
	}
	return out
}

// iface fills the interfaces whatsmeow's events hold: a node's content is
// bytes, an attribute or extension value a string. A message interface
// (FBMessage's) stays nil.
func (f *filler) iface(out reflect.Value, path, name string) {
	switch {
	case path == "binary.Node.Content":
		out.Set(reflect.ValueOf(f.bytes()))
	case out.Type().NumMethod() == 0:
		out.Set(reflect.ValueOf(f.str(path, name)))
	}
}

// attrs are a node's attributes as whatsmeow parses them: an id, a JID, a
// time in seconds and a type.
func (f *filler) attrs(path string) waBinary.Attrs {
	return waBinary.Attrs{"id": f.str(path+"{}", "id"), "from": types.NewJID(f.user(), types.DefaultUserServer),
		"t": strconv.FormatInt(f.unix(), 10), "type": "text"}
}

func (f *filler) scalar(t reflect.Type, path, name string) reflect.Value {
	switch t.Kind() {
	case reflect.String:
		return reflect.ValueOf(f.str(path, name)).Convert(t)
	case reflect.Bool:
		return reflect.ValueOf(true)
	case reflect.Float32, reflect.Float64:
		value := 3.25 + float64(f.next())
		f.floats = append(f.floats, strconv.FormatFloat(value, 'f', -1, 64))
		return reflect.ValueOf(value).Convert(t)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return reflect.ValueOf(f.next() % 100).Convert(t)
	}
	return reflect.New(t).Elem()
}

// message sets every field of m, nesting messages to the filler's depth.
func (f *filler) message(m protoreflect.Message, depth int) {
	fields := m.Descriptor().Fields()
	for i := range fields.Len() {
		fd := fields.Get(i)
		if isMessageKind(fd) && depth >= f.depth {
			continue
		}
		switch {
		case fd.IsMap():
			f.protoMap(m, fd, depth)
		case fd.IsList():
			list := m.Mutable(fd).List()
			for range 2 {
				if isMessageKind(fd) {
					element := list.NewElement()
					f.message(element.Message(), depth+1)
					list.Append(element)
				} else {
					list.Append(f.protoScalar(fd))
				}
			}
		case isMessageKind(fd):
			f.message(m.Mutable(fd).Message(), depth+1)
		default:
			m.Set(fd, f.protoScalar(fd))
		}
	}
}

func (f *filler) protoMap(m protoreflect.Message, fd protoreflect.FieldDescriptor, depth int) {
	target := m.Mutable(fd).Map()
	key := f.protoScalar(fd.MapKey()).MapKey()
	if isMessageKind(fd.MapValue()) {
		value := target.NewValue()
		f.message(value.Message(), depth+1)
		target.Set(key, value)
		return
	}
	target.Set(key, f.protoScalar(fd.MapValue()))
}

func (f *filler) protoScalar(fd protoreflect.FieldDescriptor) protoreflect.Value {
	path, name := string(fd.FullName()), string(fd.Name())
	switch fd.Kind() {
	case protoreflect.StringKind:
		return protoreflect.ValueOfString(f.str(path, name))
	case protoreflect.BytesKind:
		return protoreflect.ValueOfBytes(f.bytes())
	case protoreflect.BoolKind:
		return protoreflect.ValueOfBool(true)
	case protoreflect.EnumKind:
		values := fd.Enum().Values()
		return protoreflect.ValueOfEnum(values.Get(values.Len() - 1).Number())
	case protoreflect.FloatKind:
		f.floats = append(f.floats, strconv.Itoa(f.next())+".25")
		return protoreflect.ValueOfFloat32(float32(f.counter) + 0.25)
	case protoreflect.DoubleKind:
		f.floats = append(f.floats, strconv.Itoa(f.next())+".25")
		return protoreflect.ValueOfFloat64(float64(f.counter) + 0.25)
	}
	return f.protoInteger(fd, name)
}

func (f *filler) protoInteger(fd protoreflect.FieldDescriptor, name string) protoreflect.Value {
	n := int64(f.next() % 100)
	if isTimestampName(name) {
		n = f.unix()
	}
	switch fd.Kind() {
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return protoreflect.ValueOfInt32(int32(n))
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return protoreflect.ValueOfUint32(uint32(n))
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return protoreflect.ValueOfUint64(uint64(n))
	}
	return protoreflect.ValueOfInt64(n)
}
