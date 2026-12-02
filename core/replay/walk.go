package replay

import (
	"math"
	"reflect"
	"sort"
	"time"

	"google.golang.org/protobuf/reflect/protoreflect"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// maxDepth bounds the walk. Real events nest a quoted message a few levels
// deep; a value deeper than this is dropped, not copied.
const maxDepth = 64

// leaves is what a walk does with each value it reaches, given the field the
// value sits in. The scrubber transforms each one; the review checks what
// the scrubber left. Both walk with walker, so both see the same paths.
type leaves interface {
	visitString(value string, f field) string
	visitInteger(n int64, f field, limit uint64) int64
	visitUnsigned(n uint64, f field, limit uint64) uint64
	visitFloat(n float64, f field) float64
	visitBytes(value []byte, f field) []byte
	visitTime(at time.Time, f field) time.Time
	visitJID(jid types.JID, f field) types.JID
	visitError(err error, f field) error
	mapKey(key string, path string) string
	drop(path string)
	// noteHistory hears that the inline history at path was walked as the
	// history it holds, its values handed to these leaves one by one.
	noteHistory(path string)
	// visitSecret returns what the leaves make of a message secret, which the walker
	// seals the walked content of a sealed payload under (sealed.go).
	visitSecret(value []byte) []byte
	// noteSealed hears that a sealed payload at path was opened, its content
	// walked, and sealed again.
	noteSealed(path string)
}

// valueWalk copies a value field by field, handing each leaf to its leaves.
// Protobuf messages are cloned and walked by their descriptors. With a book,
// it learns each message secret it reaches and opens the sealed payloads
// those secrets open (sealed.go); without one, a sealed payload is bytes.
type valueWalk struct {
	leaf leaves
	book sealedBook
}

func (w valueWalk) walkValue(value any) any {
	if value == nil {
		return nil
	}
	if w.book != nil {
		w.book.learn(value)
	}
	out := w.walk(reflect.ValueOf(value), field{index: -1}, 0).Interface()
	if in, ok := value.(*events.Message); ok && in != nil && w.book != nil {
		w.walkSealed(in, out.(*events.Message), 0)
	}
	return out
}

func (w valueWalk) walk(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if depth > maxDepth {
		w.leaf.drop(f.path)
		return reflect.Zero(t)
	}
	switch {
	case t == timeType:
		return reflect.ValueOf(w.leaf.visitTime(v.Interface().(time.Time), f))
	case t == jidType:
		return reflect.ValueOf(w.leaf.visitJID(v.Interface().(types.JID), f))
	case t == durationType:
		return v // an interval, never an absolute time
	case isGeneratedMessage(t):
		return w.walkProtoValue(v, depth)
	}
	switch t.Kind() {
	case reflect.Pointer:
		return w.walkPointer(v, f, depth)
	case reflect.Struct:
		return w.walkStructure(v, depth)
	case reflect.Slice, reflect.Array:
		return w.walkSequence(v, f, depth)
	case reflect.Map:
		return w.walkMapping(v, f, depth)
	case reflect.Interface:
		return w.walkInterface(v, f, depth)
	case reflect.Invalid, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr, reflect.Float32,
		reflect.Float64, reflect.Complex64, reflect.Complex128, reflect.Chan, reflect.Func, reflect.String,
		reflect.UnsafePointer:
	}
	return w.walkScalar(v, f)
}

func (w valueWalk) walkPointer(v reflect.Value, f field, depth int) reflect.Value {
	if v.IsNil() {
		return reflect.Zero(v.Type())
	}
	out := reflect.New(v.Type().Elem())
	out.Elem().Set(w.walk(v.Elem(), f, depth+1))
	return out
}

func (w valueWalk) walkStructure(v reflect.Value, depth int) reflect.Value {
	t := v.Type()
	out := reflect.New(t).Elem()
	for i := range t.NumField() {
		declared := t.Field(i)
		at := findStructField(t, declared)
		if !declared.IsExported() {
			if !v.Field(i).IsZero() {
				w.leaf.drop(at.path)
			}
			continue
		}
		out.Field(i).Set(w.walk(v.Field(i), at, depth+1))
	}
	return out
}

// walkSequence walks a slice or an array. Bytes, in a slice or an array, are one
// value: key material unless a rule says otherwise.
func (w valueWalk) walkSequence(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if t.Kind() == reflect.Slice && v.IsNil() {
		return reflect.Zero(t)
	}
	if t.Elem().Kind() == reflect.Uint8 {
		return w.walkByteSequence(v, f, depth)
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

func (w valueWalk) walkByteSequence(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	raw := make([]byte, v.Len())
	reflect.Copy(reflect.ValueOf(raw), v)
	scrubbed := w.walkBytes(raw, f, depth)
	if t.Kind() == reflect.Slice {
		return reflect.ValueOf(scrubbed).Convert(t)
	}
	out := reflect.New(t).Elem()
	reflect.Copy(out, reflect.ValueOf(scrubbed))
	return out
}

// walkBytes hands a byte value to the leaves, except the inline history blob,
// which is walked as the history it holds and compressed again: a replay
// still has the history, and the leaves see each of its values. A blob that
// does not decode is bytes like any other.
func (w valueWalk) walkBytes(value []byte, f field, depth int) []byte {
	if f.path == inlineHistoryPath && len(value) > 0 {
		if history, err := DecodeHistory(value); err == nil {
			if w.book != nil {
				w.book.learnHistory(history)
			}
			w.walkMessage(history.ProtoReflect(), depth+1)
			if encoded, err := EncodeHistory(history); err == nil {
				w.leaf.noteHistory(f.path)
				return encoded
			}
		}
	}
	return w.leaf.visitBytes(value, f)
}

// walkMapping walks keys and values. A value is classified by its key when the
// key is a token, so an attribute named "id" is an id; under any other key
// (which the scrub rewrites, so the review could not classify by it) a value
// is text. Keys are visited in a fixed order, so two keys that scrub alike
// always resolve the same way.
func (w valueWalk) walkMapping(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if v.IsNil() {
		return reflect.Zero(t)
	}
	keys := v.MapKeys()
	sort.Slice(keys, func(i, j int) bool { return formatMapKeyText(keys[i]) < formatMapKeyText(keys[j]) })
	out := reflect.MakeMapWithSize(t, len(keys))
	for _, key := range keys {
		keyField, entry := placeGoMapEntry(f, formatEntryName(key))
		walkedKey := key
		if key.Kind() == reflect.String {
			walkedKey = reflect.ValueOf(w.leaf.mapKey(key.String(), keyField.path)).Convert(key.Type())
		}
		out.SetMapIndex(walkedKey, w.walk(v.MapIndex(key), entry, depth+1))
	}
	return out
}

// walkInterface walks what an interface holds; an error is a leaf of its own.
func (w valueWalk) walkInterface(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	out := reflect.New(t).Elem()
	if v.IsNil() {
		return out
	}
	if err, ok := v.Interface().(error); ok && t == errorType {
		out.Set(reflect.ValueOf(w.leaf.visitError(err, f)))
		return out
	}
	out.Set(w.walk(v.Elem(), f, depth+1))
	return out
}

func (w valueWalk) walkScalar(v reflect.Value, f field) reflect.Value {
	t := v.Type()
	switch t.Kind() {
	case reflect.String:
		f.named = isNamedToken(t)
		return reflect.ValueOf(w.leaf.visitString(v.String(), f)).Convert(t)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return reflect.ValueOf(w.leaf.visitInteger(v.Int(), f, findIntegerLimit(t))).Convert(t)
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		return reflect.ValueOf(w.leaf.visitUnsigned(v.Uint(), f, findIntegerLimit(t))).Convert(t)
	case reflect.Float32, reflect.Float64:
		return reflect.ValueOf(w.leaf.visitFloat(v.Float(), f)).Convert(t)
	case reflect.Bool:
		return v
	case reflect.Invalid, reflect.Complex64, reflect.Complex128, reflect.Array, reflect.Chan, reflect.Func,
		reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice, reflect.Struct, reflect.UnsafePointer:
	}
	if !v.IsZero() {
		w.leaf.drop(f.path)
	}
	return reflect.Zero(t)
}

// findIntegerLimit returns the largest value a Go integer type holds, or 0 for a
// type that is not an integer.
func findIntegerLimit(t reflect.Type) uint64 {
	switch t.Kind() {
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return uint64(1)<<(t.Bits()-1) - 1
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		return uint64(math.MaxUint64) >> (64 - t.Bits())
	case reflect.Invalid, reflect.Bool, reflect.Float32, reflect.Float64, reflect.Complex64, reflect.Complex128,
		reflect.Array, reflect.Chan, reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice,
		reflect.String, reflect.Struct, reflect.UnsafePointer:
	}
	return 0
}

// The walk of a generated protobuf message, by its descriptor: the walker's half that sees protobuf's own kinds.
// Beside it, where each kind of field sits (a protobuf field, a protobuf map's keys and values, a Go struct's
// field, a Go map's keys and values): the one place the walker, the planter and the rules derive a path.

// walkProtoValue walks a generated message: a clone, field by field.
func (w valueWalk) walkProtoValue(v reflect.Value, depth int) reflect.Value {
	if v.IsNil() {
		return v
	}
	clone := proto.Clone(v.Interface().(proto.Message))
	w.walkMessage(clone.ProtoReflect(), depth+1)
	return reflect.ValueOf(clone)
}

// walkMessage walks a message in place. Unknown fields are dropped: they are
// opaque bytes of fields newer than whatsmeow's protos.
func (w valueWalk) walkMessage(m protoreflect.Message, depth int) {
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
			w.leaf.drop(findProtoField(e.fd).path)
			m.Clear(e.fd)
			continue
		}
		w.walkProtoField(m, e.fd, e.v, depth)
	}
}

func (w valueWalk) walkProtoField(m protoreflect.Message, fd protoreflect.FieldDescriptor, v protoreflect.Value, depth int) {
	f := findProtoField(fd)
	switch {
	case fd.IsMap():
		w.walkProtoMap(m, fd, v.Map(), f, depth)
	case fd.IsList():
		list := v.List()
		for i := range list.Len() {
			f.index = i
			if isMessageKind(fd) {
				w.walkMessage(list.Get(i).Message(), depth+1)
			} else {
				list.Set(i, w.walkProtoScalar(fd, list.Get(i), f, depth))
			}
		}
	case isMessageKind(fd):
		w.walkMessage(m.Mutable(fd).Message(), depth+1)
	default:
		m.Set(fd, w.walkProtoScalar(fd, v, f, depth))
	}
}

func isMessageKind(fd protoreflect.FieldDescriptor) bool {
	return fd.Kind() == protoreflect.MessageKind || fd.Kind() == protoreflect.GroupKind
}

// walkProtoMap rebuilds a map with walked keys and values, in key order. Keys
// are path.key and values path.value, both under the map field's name.
func (w valueWalk) walkProtoMap(m protoreflect.Message, fd protoreflect.FieldDescriptor, source protoreflect.Map, f field, depth int) {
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
	keyField, valueField := placeProtoMapEntry(f)
	for _, e := range entries {
		key := w.walkProtoScalar(fd.MapKey(), e.k.Value(), keyField, depth).MapKey()
		if isMessageKind(fd.MapValue()) {
			w.walkMessage(e.v.Message(), depth+1)
			target.Set(key, e.v)
			continue
		}
		target.Set(key, w.walkProtoScalar(fd.MapValue(), e.v, valueField, depth))
	}
}

// placeProtoMapEntry returns where a protobuf map's keys and values sit.
func placeProtoMapEntry(f field) (key, value field) {
	return field{path: f.path + ".key", name: f.name, index: -1}, field{path: f.path + ".value", name: f.name, index: -1}
}

// placeGoMapEntry returns where a Go map's keys and values sit: a key under the
// map's own name, a value under name, its key's (formatEntryName).
func placeGoMapEntry(m field, name string) (key, value field) {
	return field{path: m.path + "{key}", name: m.name, index: -1}, field{path: m.path + "{}", name: name, index: -1}
}

func (w valueWalk) walkProtoScalar(fd protoreflect.FieldDescriptor, v protoreflect.Value, f field, depth int) protoreflect.Value {
	switch fd.Kind() {
	case protoreflect.StringKind:
		return protoreflect.ValueOfString(w.leaf.visitString(v.String(), f))
	case protoreflect.BytesKind:
		return protoreflect.ValueOfBytes(w.walkBytes(v.Bytes(), f, depth))
	case protoreflect.FloatKind:
		return protoreflect.ValueOfFloat32(float32(w.leaf.visitFloat(v.Float(), f)))
	case protoreflect.DoubleKind:
		return protoreflect.ValueOfFloat64(w.leaf.visitFloat(v.Float(), f))
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return protoreflect.ValueOfInt32(int32(w.leaf.visitInteger(v.Int(), f, findProtoLimit(fd.Kind()))))
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		return protoreflect.ValueOfInt64(w.leaf.visitInteger(v.Int(), f, findProtoLimit(fd.Kind())))
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return protoreflect.ValueOfUint32(uint32(w.leaf.visitUnsigned(v.Uint(), f, findProtoLimit(fd.Kind()))))
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return protoreflect.ValueOfUint64(w.leaf.visitUnsigned(v.Uint(), f, findProtoLimit(fd.Kind())))
	case protoreflect.BoolKind, protoreflect.EnumKind, protoreflect.MessageKind, protoreflect.GroupKind:
	}
	return v
}
