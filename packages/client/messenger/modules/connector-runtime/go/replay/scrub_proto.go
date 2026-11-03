package replay

import (
	"bytes"
	"compress/zlib"
	"errors"
	"io"
	"reflect"
	"sort"
	"strconv"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
)

// inlineHistoryPath is the first history sync's blob, carried inside its
// notification: a compressed HistorySync, scrubbed as one rather than
// replaced, so the replay still has the history.
const inlineHistoryPath = "WAWebProtobufsE2E.HistorySyncNotification.initialHistBootstrapInlinePayload"

// maxInlineHistory bounds the decompressed inline blob. WhatsApp sends a few
// hundred kilobytes; a larger blob is treated as opaque bytes.
const maxInlineHistory = 64 << 20

// protoValue scrubs a generated message: a clone, walked field by field.
func (s *Scrubber) protoValue(v reflect.Value, depth int) reflect.Value {
	if v.IsNil() {
		return v
	}
	clone := proto.Clone(v.Interface().(proto.Message))
	s.message(clone.ProtoReflect(), depth+1)
	return reflect.ValueOf(clone)
}

// message scrubs a message in place. Unknown fields are dropped: they are
// opaque bytes of fields newer than whatsmeow's protos.
func (s *Scrubber) message(m protoreflect.Message, depth int) {
	if len(m.GetUnknown()) > 0 {
		s.note(dropValue, string(m.Descriptor().FullName())+".unknown")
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
			s.note(dropValue, string(e.fd.FullName()))
			m.Clear(e.fd)
			continue
		}
		s.protoField(m, e.fd, e.v, depth)
	}
}

func (s *Scrubber) protoField(m protoreflect.Message, fd protoreflect.FieldDescriptor, v protoreflect.Value, depth int) {
	f := field{path: string(fd.FullName()), name: string(fd.Name()), index: -1}
	switch {
	case fd.IsMap():
		s.protoMap(m, fd, v.Map(), f, depth)
	case fd.IsList():
		list := v.List()
		for i := range list.Len() {
			f.index = i
			if isMessageKind(fd) {
				s.message(list.Get(i).Message(), depth+1)
			} else {
				list.Set(i, s.protoScalar(fd, list.Get(i), f, depth))
			}
		}
	case isMessageKind(fd):
		s.message(m.Mutable(fd).Message(), depth+1)
	default:
		m.Set(fd, s.protoScalar(fd, v, f, depth))
	}
}

func isMessageKind(fd protoreflect.FieldDescriptor) bool {
	return fd.Kind() == protoreflect.MessageKind || fd.Kind() == protoreflect.GroupKind
}

// protoMap rebuilds a map with scrubbed keys and values, in key order.
func (s *Scrubber) protoMap(m protoreflect.Message, fd protoreflect.FieldDescriptor, source protoreflect.Map, f field, depth int) {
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
	keyField := field{path: f.path + ".key", name: f.name, index: -1}
	valueField := field{path: f.path + ".value", name: f.name, index: -1}
	for _, e := range entries {
		key := s.protoScalar(fd.MapKey(), e.k.Value(), keyField, depth).MapKey()
		if isMessageKind(fd.MapValue()) {
			s.message(e.v.Message(), depth+1)
			target.Set(key, e.v)
			continue
		}
		target.Set(key, s.protoScalar(fd.MapValue(), e.v, valueField, depth))
	}
}

func (s *Scrubber) protoScalar(fd protoreflect.FieldDescriptor, v protoreflect.Value, f field, depth int) protoreflect.Value {
	switch fd.Kind() {
	case protoreflect.StringKind:
		return protoreflect.ValueOfString(s.str(v.String(), f))
	case protoreflect.BytesKind:
		return protoreflect.ValueOfBytes(s.bytesField(v.Bytes(), f, depth))
	case protoreflect.FloatKind:
		s.note(zeroValue, f.path)
		return protoreflect.ValueOfFloat32(0)
	case protoreflect.DoubleKind:
		s.note(zeroValue, f.path)
		return protoreflect.ValueOfFloat64(0)
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return protoreflect.ValueOfInt32(int32(s.integer(v.Int(), f)))
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		return protoreflect.ValueOfInt64(s.integer(v.Int(), f))
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return protoreflect.ValueOfUint32(uint32(s.unsigned(v.Uint(), f)))
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return protoreflect.ValueOfUint64(s.unsigned(v.Uint(), f))
	}
	return v
}

// bytesField scrubs bytes: always as a secret, except the inline history
// blob, which is scrubbed as the history it holds.
func (s *Scrubber) bytesField(value []byte, f field, depth int) []byte {
	if len(value) == 0 {
		return value
	}
	if f.path == inlineHistoryPath {
		if out, ok := s.inlineHistory(value, depth); ok {
			s.note(nestedSync, f.path)
			return out
		}
	}
	s.note(mapSecret, f.path)
	return s.secretBytes(value)
}

// DecodeHistory decodes a history sync blob as whatsmeow's
// DownloadHistorySync does (zlib, then a HistorySync), without storing
// anything or dispatching events.
func DecodeHistory(blob []byte) (*waHistorySync.HistorySync, error) {
	reader, err := zlib.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil, err
	}
	raw, err := io.ReadAll(io.LimitReader(reader, maxInlineHistory+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > maxInlineHistory {
		return nil, errors.New("replay: history blob over the size bound")
	}
	var history waHistorySync.HistorySync
	if err := (proto.UnmarshalOptions{AllowPartial: true}).Unmarshal(raw, &history); err != nil {
		return nil, err
	}
	return &history, nil
}

// EncodeHistory is DecodeHistory's inverse: the history, marshalled
// deterministically and compressed with zlib, as WhatsApp sends a history
// sync blob.
func EncodeHistory(history *waHistorySync.HistorySync) ([]byte, error) {
	raw, err := proto.MarshalOptions{Deterministic: true, AllowPartial: true}.Marshal(history)
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	writer := zlib.NewWriter(&out)
	if _, err := writer.Write(raw); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// inlineHistory scrubs an inline history blob as the history it holds and
// encodes it again.
func (s *Scrubber) inlineHistory(blob []byte, depth int) ([]byte, bool) {
	history, err := DecodeHistory(blob)
	if err != nil {
		return nil, false
	}
	s.message(history.ProtoReflect(), depth+1)
	scrubbed, err := EncodeHistory(history)
	return scrubbed, err == nil
}

func parseDecimal(value string) (int64, bool) {
	n, err := strconv.ParseInt(value, 10, 64)
	return n, err == nil
}

func formatDecimal(n int64) string {
	return strconv.FormatInt(n, 10)
}
