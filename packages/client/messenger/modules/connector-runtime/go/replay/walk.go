package replay

import (
	"math"
	"reflect"
	"sort"
	"time"

	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/runtime/protoimpl"
)

// maxDepth bounds the walk. Real events nest a quoted message a few levels
// deep; a value deeper than this is dropped, not copied.
const maxDepth = 64

// leaves is what a walk does with each value it reaches, given the field the
// value sits in. The scrubber transforms each one; the review checks what
// the scrubber left. Both walk with walker, so both see the same paths.
type leaves interface {
	str(value string, f field) string
	integer(n int64, f field, limit uint64) int64
	unsigned(n uint64, f field, limit uint64) uint64
	float(n float64, f field) float64
	bytes(value []byte, f field) []byte
	time(at time.Time, f field) time.Time
	jid(jid types.JID, f field) types.JID
	err(err error, f field) error
	mapKey(key string, path string) string
	drop(path string)
	// history hears that the inline history at path was walked as the
	// history it holds, its values handed to these leaves one by one.
	history(path string)
}

// walker copies a value field by field, handing each leaf to its leaves.
// Protobuf messages are cloned and walked by their descriptors.
type walker struct{ leaf leaves }

var (
	timeType     = reflect.TypeFor[time.Time]()
	durationType = reflect.TypeFor[time.Duration]()
	jidType      = reflect.TypeFor[types.JID]()
	errorType    = reflect.TypeFor[error]()
	messageType  = reflect.TypeFor[proto.Message]()
	messageState = reflect.TypeFor[protoimpl.MessageState]()
)

// isGeneratedMessage reports a generated protobuf message. Implementing
// proto.Message is not enough: events.AppState does so through an embedded
// message, and must be walked as the struct it is.
func isGeneratedMessage(t reflect.Type) bool {
	if t.Kind() != reflect.Pointer || t.Elem().Kind() != reflect.Struct || !t.Implements(messageType) {
		return false
	}
	state, ok := t.Elem().FieldByName("state")
	return ok && len(state.Index) == 1 && state.Type == messageState
}

func (w walker) value(value any) any {
	if value == nil {
		return nil
	}
	return w.walk(reflect.ValueOf(value), field{index: -1}, 0).Interface()
}

func (w walker) walk(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if depth > maxDepth {
		w.leaf.drop(f.path)
		return reflect.Zero(t)
	}
	switch {
	case t == timeType:
		return reflect.ValueOf(w.leaf.time(v.Interface().(time.Time), f))
	case t == jidType:
		return reflect.ValueOf(w.leaf.jid(v.Interface().(types.JID), f))
	case t == durationType:
		return v // an interval, never an absolute time
	case isGeneratedMessage(t):
		return w.protoValue(v, depth)
	}
	switch t.Kind() {
	case reflect.Pointer:
		return w.pointer(v, f, depth)
	case reflect.Struct:
		return w.structure(v, depth)
	case reflect.Slice, reflect.Array:
		return w.sequence(v, f, depth)
	case reflect.Map:
		return w.mapping(v, f, depth)
	case reflect.Interface:
		return w.iface(v, f, depth)
	}
	return w.scalar(v, f)
}

func (w walker) pointer(v reflect.Value, f field, depth int) reflect.Value {
	if v.IsNil() {
		return reflect.Zero(v.Type())
	}
	out := reflect.New(v.Type().Elem())
	out.Elem().Set(w.walk(v.Elem(), f, depth+1))
	return out
}

func (w walker) structure(v reflect.Value, depth int) reflect.Value {
	t := v.Type()
	out := reflect.New(t).Elem()
	for i := range t.NumField() {
		declared := t.Field(i)
		path := t.String() + "." + declared.Name
		if !declared.IsExported() {
			if !v.Field(i).IsZero() {
				w.leaf.drop(path)
			}
			continue
		}
		out.Field(i).Set(w.walk(v.Field(i), field{path: path, name: declared.Name, index: -1}, depth+1))
	}
	return out
}

// sequence walks a slice or an array. Bytes, in a slice or an array, are one
// value: key material unless a rule says otherwise.
func (w walker) sequence(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if t.Kind() == reflect.Slice && v.IsNil() {
		return reflect.Zero(t)
	}
	if t.Elem().Kind() == reflect.Uint8 {
		return w.byteSequence(v, f, depth)
	}
	out := reflect.New(t).Elem()
	if t.Kind() == reflect.Slice {
		out = reflect.MakeSlice(t, v.Len(), v.Len())
	}
	for i := range v.Len() {
		element := f
		element.index = i
		out.Index(i).Set(w.walk(v.Index(i), element, depth+1))
	}
	return out
}

func (w walker) byteSequence(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	raw := make([]byte, v.Len())
	reflect.Copy(reflect.ValueOf(raw), v)
	scrubbed := w.bytes(raw, f, depth)
	if t.Kind() == reflect.Slice {
		return reflect.ValueOf(scrubbed).Convert(t)
	}
	out := reflect.New(t).Elem()
	reflect.Copy(out, reflect.ValueOf(scrubbed))
	return out
}

// bytes hands a byte value to the leaves, except the inline history blob,
// which is walked as the history it holds and compressed again: a replay
// still has the history, and the leaves see each of its values. A blob that
// does not decode is bytes like any other.
func (w walker) bytes(value []byte, f field, depth int) []byte {
	if f.path == inlineHistoryPath && len(value) > 0 {
		if history, err := DecodeHistory(value); err == nil {
			w.message(history.ProtoReflect(), depth+1)
			if encoded, err := EncodeHistory(history); err == nil {
				w.leaf.history(f.path)
				return encoded
			}
		}
	}
	return w.leaf.bytes(value, f)
}

// mapping walks keys and values. A value is classified by its key when the
// key is a token, so an attribute named "id" is an id; under any other key
// (which the scrub rewrites, so the review could not classify by it) a value
// is text. Keys are visited in a fixed order, so two keys that scrub alike
// always resolve the same way.
func (w walker) mapping(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if v.IsNil() {
		return reflect.Zero(t)
	}
	keys := v.MapKeys()
	sort.Slice(keys, func(i, j int) bool { return mapKeyText(keys[i]) < mapKeyText(keys[j]) })
	out := reflect.MakeMapWithSize(t, len(keys))
	for _, key := range keys {
		name := mapKeyText(key)
		if key.Kind() == reflect.String && validated(keepToken, name) != keepToken {
			name = ""
		}
		entry := field{path: f.path + "{}", name: name, index: -1}
		walkedKey := key
		if key.Kind() == reflect.String {
			walkedKey = reflect.ValueOf(w.leaf.mapKey(key.String(), f.path+"{key}")).Convert(key.Type())
		}
		out.SetMapIndex(walkedKey, w.walk(v.MapIndex(key), entry, depth+1))
	}
	return out
}

func mapKeyText(key reflect.Value) string {
	if key.Kind() == reflect.String {
		return key.String()
	}
	return key.Type().String()
}

// iface walks what an interface holds; an error is a leaf of its own.
func (w walker) iface(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	out := reflect.New(t).Elem()
	if v.IsNil() {
		return out
	}
	if err, ok := v.Interface().(error); ok && t == errorType {
		out.Set(reflect.ValueOf(w.leaf.err(err, f)))
		return out
	}
	out.Set(w.walk(v.Elem(), f, depth+1))
	return out
}

func (w walker) scalar(v reflect.Value, f field) reflect.Value {
	t := v.Type()
	switch t.Kind() {
	case reflect.String:
		f.named = isNamedToken(t)
		return reflect.ValueOf(w.leaf.str(v.String(), f)).Convert(t)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return reflect.ValueOf(w.leaf.integer(v.Int(), f, integerLimit(t))).Convert(t)
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		return reflect.ValueOf(w.leaf.unsigned(v.Uint(), f, integerLimit(t))).Convert(t)
	case reflect.Float32, reflect.Float64:
		return reflect.ValueOf(w.leaf.float(v.Float(), f)).Convert(t)
	case reflect.Bool:
		return v
	}
	if !v.IsZero() {
		w.leaf.drop(f.path)
	}
	return reflect.Zero(t)
}

// integerLimit is the largest value a Go integer type holds, or 0 for a
// type that is not an integer.
func integerLimit(t reflect.Type) uint64 {
	switch t.Kind() {
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return uint64(1)<<(t.Bits()-1) - 1
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		return uint64(math.MaxUint64) >> (64 - t.Bits())
	}
	return 0
}

// protoLimit is the largest value a protobuf integer kind holds, or 0 for a
// kind that is not an integer.
func protoLimit(kind protoreflect.Kind) uint64 {
	switch kind {
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return math.MaxInt32
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		return math.MaxInt64
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return math.MaxUint32
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return math.MaxUint64
	}
	return 0
}

// protoValue walks a generated message: a clone, field by field.
func (w walker) protoValue(v reflect.Value, depth int) reflect.Value {
	if v.IsNil() {
		return v
	}
	clone := proto.Clone(v.Interface().(proto.Message))
	w.message(clone.ProtoReflect(), depth+1)
	return reflect.ValueOf(clone)
}

// message walks a message in place. Unknown fields are dropped: they are
// opaque bytes of fields newer than whatsmeow's protos.
func (w walker) message(m protoreflect.Message, depth int) {
	if len(m.GetUnknown()) > 0 {
		w.leaf.drop(string(m.Descriptor().FullName()) + ".unknown")
		m.SetUnknown(nil)
	}
	type entry struct {
		fd protoreflect.FieldDescriptor
		v  protoreflect.Value
	}
	var entries []entry
	m.Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		entries = append(entries, entry{fd, v})
		return true
	})
	for _, e := range entries {
		if depth > maxDepth {
			w.leaf.drop(string(e.fd.FullName()))
			m.Clear(e.fd)
			continue
		}
		w.protoField(m, e.fd, e.v, depth)
	}
}

func (w walker) protoField(m protoreflect.Message, fd protoreflect.FieldDescriptor, v protoreflect.Value, depth int) {
	f := field{path: string(fd.FullName()), name: string(fd.Name()), index: -1}
	switch {
	case fd.IsMap():
		w.protoMap(m, fd, v.Map(), f, depth)
	case fd.IsList():
		list := v.List()
		for i := range list.Len() {
			f.index = i
			if isMessageKind(fd) {
				w.message(list.Get(i).Message(), depth+1)
			} else {
				list.Set(i, w.protoScalar(fd, list.Get(i), f, depth))
			}
		}
	case isMessageKind(fd):
		w.message(m.Mutable(fd).Message(), depth+1)
	default:
		m.Set(fd, w.protoScalar(fd, v, f, depth))
	}
}

func isMessageKind(fd protoreflect.FieldDescriptor) bool {
	return fd.Kind() == protoreflect.MessageKind || fd.Kind() == protoreflect.GroupKind
}

// protoMap rebuilds a map with walked keys and values, in key order. Keys
// are path.key and values path.value, both under the map field's name.
func (w walker) protoMap(m protoreflect.Message, fd protoreflect.FieldDescriptor, source protoreflect.Map, f field, depth int) {
	type entry struct {
		k protoreflect.MapKey
		v protoreflect.Value
	}
	var entries []entry
	source.Range(func(k protoreflect.MapKey, v protoreflect.Value) bool {
		entries = append(entries, entry{k, v})
		return true
	})
	sort.Slice(entries, func(i, j int) bool { return entries[i].k.String() < entries[j].k.String() })
	m.Clear(fd)
	target := m.Mutable(fd).Map()
	keyField, valueField := mapFields(f)
	for _, e := range entries {
		key := w.protoScalar(fd.MapKey(), e.k.Value(), keyField, depth).MapKey()
		if isMessageKind(fd.MapValue()) {
			w.message(e.v.Message(), depth+1)
			target.Set(key, e.v)
			continue
		}
		target.Set(key, w.protoScalar(fd.MapValue(), e.v, valueField, depth))
	}
}

// fieldPath is a protobuf field's path as the walker names it, read from the
// message's own descriptor rather than typed out. A field upstream renames or
// removes stops the package as it loads (every test run, the recorder build
// at start), so no rule naming it can fall back silently.
func fieldPath(m proto.Message, name protoreflect.Name) string {
	message := m.ProtoReflect().Descriptor()
	fd := message.Fields().ByName(name)
	if fd == nil {
		panic("replay: " + string(message.FullName()) + " has no field " + string(name))
	}
	return string(fd.FullName())
}

// mapFields are where a protobuf map's keys and values sit.
func mapFields(f field) (key, value field) {
	return field{path: f.path + ".key", name: f.name, index: -1}, field{path: f.path + ".value", name: f.name, index: -1}
}

func (w walker) protoScalar(fd protoreflect.FieldDescriptor, v protoreflect.Value, f field, depth int) protoreflect.Value {
	switch fd.Kind() {
	case protoreflect.StringKind:
		return protoreflect.ValueOfString(w.leaf.str(v.String(), f))
	case protoreflect.BytesKind:
		return protoreflect.ValueOfBytes(w.bytes(v.Bytes(), f, depth))
	case protoreflect.FloatKind:
		return protoreflect.ValueOfFloat32(float32(w.leaf.float(v.Float(), f)))
	case protoreflect.DoubleKind:
		return protoreflect.ValueOfFloat64(w.leaf.float(v.Float(), f))
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return protoreflect.ValueOfInt32(int32(w.leaf.integer(v.Int(), f, protoLimit(fd.Kind()))))
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		return protoreflect.ValueOfInt64(w.leaf.integer(v.Int(), f, protoLimit(fd.Kind())))
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return protoreflect.ValueOfUint32(uint32(w.leaf.unsigned(v.Uint(), f, protoLimit(fd.Kind()))))
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return protoreflect.ValueOfUint64(w.leaf.unsigned(v.Uint(), f, protoLimit(fd.Kind())))
	}
	return v
}
