package replay

import (
	"math"
	"reflect"
	"sort"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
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
	// secret is what the leaves make of a message secret, which the walker
	// seals the walked content of a sealed payload under (sealed.go).
	secret(value []byte) []byte
	// sealed hears that a sealed payload at path was opened, its content
	// walked, and sealed again.
	sealed(path string)
}

// walker copies a value field by field, handing each leaf to its leaves.
// Protobuf messages are cloned and walked by their descriptors. With a book,
// it learns each message secret it reaches and opens the sealed payloads
// those secrets open (sealed.go); without one, a sealed payload is bytes.
type walker struct {
	leaf leaves
	book secretBook
}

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
	if w.book != nil {
		w.book.learn(value)
	}
	out := w.walk(reflect.ValueOf(value), field{index: -1}, 0).Interface()
	if in, ok := value.(*events.Message); ok && in != nil && w.book != nil {
		w.sealed(in, out.(*events.Message), 0)
	}
	return out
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
	case reflect.Invalid, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr, reflect.Float32,
		reflect.Float64, reflect.Complex64, reflect.Complex128, reflect.Chan, reflect.Func, reflect.String,
		reflect.UnsafePointer:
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
		at := structFieldOf(t, declared)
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
			if w.book != nil {
				w.book.learnHistory(history)
			}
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
		keyField, entry := goMapFields(f, entryName(key))
		walkedKey := key
		if key.Kind() == reflect.String {
			walkedKey = reflect.ValueOf(w.leaf.mapKey(key.String(), keyField.path)).Convert(key.Type())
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
	case reflect.Invalid, reflect.Complex64, reflect.Complex128, reflect.Array, reflect.Chan, reflect.Func,
		reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice, reflect.Struct, reflect.UnsafePointer:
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
	case reflect.Invalid, reflect.Bool, reflect.Float32, reflect.Float64, reflect.Complex64, reflect.Complex128,
		reflect.Array, reflect.Chan, reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice,
		reflect.String, reflect.Struct, reflect.UnsafePointer:
	}
	return 0
}
