package replay

import (
	"math"
	"reflect"
	"sort"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
)

// The walk of a generated protobuf message, by its descriptor: the walker's half that sees protobuf's own kinds.
// Beside it, where each kind of field sits (a protobuf field, a protobuf map's keys and values, a Go struct's
// field, a Go map's keys and values): the one place the walker, the planter and the rules derive a path.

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
	case protoreflect.BoolKind, protoreflect.EnumKind, protoreflect.FloatKind, protoreflect.DoubleKind,
		protoreflect.StringKind, protoreflect.BytesKind, protoreflect.MessageKind, protoreflect.GroupKind:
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
			w.leaf.drop(protoFieldOf(e.fd).path)
			m.Clear(e.fd)
			continue
		}
		w.protoField(m, e.fd, e.v, depth)
	}
}

func (w walker) protoField(m protoreflect.Message, fd protoreflect.FieldDescriptor, v protoreflect.Value, depth int) {
	f := protoFieldOf(fd)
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
// at start), so no rule naming it can fall back silently. The panic is a
// constant, as every panic in the recorder is (the recorderpanic analyzer):
// its traceback's frames name the rule's line.
func fieldPath(m proto.Message, name protoreflect.Name) string {
	fd := m.ProtoReflect().Descriptor().Fields().ByName(name)
	if fd == nil {
		panic("replay: a rule names a protobuf field its message does not have")
	}
	return protoFieldOf(fd).path
}

// mapFields are where a protobuf map's keys and values sit.
func mapFields(f field) (key, value field) {
	return field{path: f.path + ".key", name: f.name, index: -1}, field{path: f.path + ".value", name: f.name, index: -1}
}

// protoFieldOf is where a protobuf field's values sit: its full name, under
// its own name.
func protoFieldOf(fd protoreflect.FieldDescriptor) field {
	return field{path: string(fd.FullName()), name: string(fd.Name()), index: -1}
}

// structFieldOf is where a Go struct's field sits: the struct type's name,
// then the field's.
func structFieldOf(t reflect.Type, declared reflect.StructField) field {
	return field{path: t.String() + "." + declared.Name, name: declared.Name, index: -1}
}

// goMapFields are where a Go map's keys and values sit: a key under the
// map's own name, a value under name, its key's (entryName).
func goMapFields(m field, name string) (key, value field) {
	return field{path: m.path + "{key}", name: m.name, index: -1}, field{path: m.path + "{}", name: name, index: -1}
}

// entryName is the name a Go map's value is classified by: its key's, when
// the key is a token or no string, and "" under any other key, which the
// scrub rewrites, so the review could not classify by it.
func entryName(key reflect.Value) string {
	name := mapKeyText(key)
	if key.Kind() == reflect.String && validated(keepToken, name) != keepToken {
		return ""
	}
	return name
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
	case protoreflect.BoolKind, protoreflect.EnumKind, protoreflect.MessageKind, protoreflect.GroupKind:
	}
	return v
}
