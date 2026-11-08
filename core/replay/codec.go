package replay

import (
	"encoding/base64"
	"fmt"
	"reflect"
	"strconv"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

// The codec writes a value as plain JSON that decode reads back into the
// same Go type: structs by field name (zero fields left out), protobuf
// messages as protojson, times in RFC 3339 (UTC), JIDs as strings, bytes in
// base64, and an interface as {"type", "value"}. Map keys come out sorted, so
// the same value always gives the same bytes.

// interfaceTypes are the concrete types an interface field may hold in a
// recording, other than protobuf messages (found by their full name).
var interfaceTypes = func() map[string]reflect.Type {
	found := map[string]reflect.Type{}
	for _, value := range []any{"", 0, int32(0), int64(0), uint8(0), uint16(0), uint32(0), uint64(0), false, 0.0,
		[]byte(nil), []string(nil), []any(nil), map[string]any(nil), types.JID{}, time.Time{},
		waBinary.Node{}, []waBinary.Node(nil)} {
		found[reflect.TypeOf(value).String()] = reflect.TypeOf(value)
	}
	return found
}()

const protoTypePrefix = "proto:"

func encode(v reflect.Value) (any, error) {
	t := v.Type()
	switch {
	case t == timeType:
		return v.Interface().(time.Time).UTC().Format(time.RFC3339Nano), nil
	case t == jidType:
		return encodeJID(v.Interface().(types.JID)), nil
	case isGeneratedMessage(t):
		return encodeMessage(v)
	}
	switch t.Kind() {
	case reflect.Pointer:
		if v.IsNil() {
			return nil, nil
		}
		return encode(v.Elem())
	case reflect.Interface:
		return encodeInterface(v)
	case reflect.Struct:
		return encodeStruct(v)
	case reflect.Slice, reflect.Array:
		return encodeSequence(v)
	case reflect.Map:
		return encodeMap(v)
	case reflect.Invalid, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr, reflect.Float32,
		reflect.Float64, reflect.Complex64, reflect.Complex128, reflect.Chan, reflect.Func, reflect.String,
		reflect.UnsafePointer:
	}
	return encodeScalar(v)
}

func encodeScalar(v reflect.Value) (any, error) {
	switch v.Kind() {
	case reflect.String:
		return v.String(), nil
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return v.Int(), nil
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return v.Uint(), nil
	case reflect.Float32, reflect.Float64:
		return v.Float(), nil
	case reflect.Bool:
		return v.Bool(), nil
	case reflect.Invalid, reflect.Uintptr, reflect.Complex64, reflect.Complex128, reflect.Array, reflect.Chan,
		reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice, reflect.Struct,
		reflect.UnsafePointer:
	}
	return nil, fmt.Errorf("replay: cannot encode a %s", v.Type())
}

// encodeJID writes a JID as its string, unless it has an integrator, which
// the string form does not carry.
func encodeJID(jid types.JID) any {
	if jid.Integrator == 0 {
		return jid.String()
	}
	return map[string]any{"User": jid.User, "RawAgent": jid.RawAgent, "Device": jid.Device,
		"Integrator": jid.Integrator, "Server": jid.Server}
}

func encodeMessage(v reflect.Value) (any, error) {
	if v.IsNil() {
		return nil, nil
	}
	raw, err := protojson.MarshalOptions{AllowPartial: true}.Marshal(v.Interface().(proto.Message))
	if err != nil {
		return nil, err
	}
	return parseJSON(raw)
}

func encodeInterface(v reflect.Value) (any, error) {
	if v.IsNil() {
		return nil, nil
	}
	if v.Type() == errorType {
		return map[string]any{"error": v.Interface().(error).Error()}, nil
	}
	inner := v.Elem()
	tag := inner.Type().String()
	if isGeneratedMessage(inner.Type()) {
		tag = protoTypePrefix + string(inner.Interface().(proto.Message).ProtoReflect().Descriptor().FullName())
	} else if interfaceTypes[tag] == nil {
		return nil, fmt.Errorf("replay: cannot encode an interface holding %s", tag)
	}
	value, err := encode(inner)
	return map[string]any{"type": tag, "value": value}, err
}

func encodeStruct(v reflect.Value) (any, error) {
	out := map[string]any{}
	for i := range v.NumField() {
		declared := v.Type().Field(i)
		if !declared.IsExported() || v.Field(i).IsZero() {
			continue
		}
		value, err := encode(v.Field(i))
		if err != nil {
			return nil, err
		}
		out[declared.Name] = value
	}
	return out, nil
}

func encodeSequence(v reflect.Value) (any, error) {
	if v.Kind() == reflect.Slice && v.IsNil() {
		return nil, nil
	}
	if v.Type().Elem().Kind() == reflect.Uint8 && v.Kind() == reflect.Slice {
		return base64.StdEncoding.EncodeToString(v.Bytes()), nil
	}
	out := make([]any, v.Len())
	for i := range out {
		value, err := encode(v.Index(i))
		if err != nil {
			return nil, err
		}
		out[i] = value
	}
	return out, nil
}

func encodeMap(v reflect.Value) (any, error) {
	if v.IsNil() {
		return nil, nil
	}
	out := make(map[string]any, v.Len())
	iter := v.MapRange()
	for iter.Next() {
		key, err := mapKeyString(iter.Key())
		if err != nil {
			return nil, err
		}
		value, err := encode(iter.Value())
		if err != nil {
			return nil, err
		}
		out[key] = value
	}
	return out, nil
}

func mapKeyString(key reflect.Value) (string, error) {
	switch key.Kind() {
	case reflect.String:
		return key.String(), nil
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return strconv.FormatInt(key.Int(), 10), nil
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return strconv.FormatUint(key.Uint(), 10), nil
	case reflect.Invalid, reflect.Bool, reflect.Uintptr, reflect.Float32, reflect.Float64, reflect.Complex64,
		reflect.Complex128, reflect.Array, reflect.Chan, reflect.Func, reflect.Interface, reflect.Map,
		reflect.Pointer, reflect.Slice, reflect.Struct, reflect.UnsafePointer:
	}
	return "", fmt.Errorf("replay: cannot encode a map key of %s", key.Type())
}
