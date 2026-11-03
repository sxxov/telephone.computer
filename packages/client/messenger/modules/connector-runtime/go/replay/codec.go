package replay

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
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
	}
	return "", fmt.Errorf("replay: cannot encode a map key of %s", key.Type())
}

// parseJSON reads JSON into plain data, keeping numbers exact.
func parseJSON(raw []byte) (any, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var out any
	err := decoder.Decode(&out)
	return out, err
}

// decode reads plain data (from parseJSON) back into a value of type t.
func decode(t reflect.Type, data any) (reflect.Value, error) {
	if data == nil {
		return reflect.Zero(t), nil
	}
	switch {
	case t == timeType:
		return decodeTime(data)
	case t == jidType:
		return decodeJID(data)
	case isGeneratedMessage(t):
		return decodeMessage(t, data)
	}
	switch t.Kind() {
	case reflect.Pointer:
		inner, err := decode(t.Elem(), data)
		if err != nil {
			return reflect.Value{}, err
		}
		out := reflect.New(t.Elem())
		out.Elem().Set(inner)
		return out, nil
	case reflect.Interface:
		return decodeInterface(t, data)
	case reflect.Struct:
		return decodeStruct(t, data)
	case reflect.Slice, reflect.Array:
		return decodeSequence(t, data)
	case reflect.Map:
		return decodeMap(t, data)
	}
	return decodeScalar(t, data)
}

func decodeTime(data any) (reflect.Value, error) {
	text, _ := data.(string)
	at, err := time.Parse(time.RFC3339Nano, text)
	return reflect.ValueOf(at), err
}

func decodeJID(data any) (reflect.Value, error) {
	if text, ok := data.(string); ok {
		jid, err := types.ParseJID(text)
		return reflect.ValueOf(jid), err
	}
	return decodeStruct(jidType, data)
}

func decodeMessage(t reflect.Type, data any) (reflect.Value, error) {
	raw, err := json.Marshal(data)
	if err != nil {
		return reflect.Value{}, err
	}
	out := reflect.New(t.Elem())
	err = protojson.UnmarshalOptions{AllowPartial: true}.Unmarshal(raw, out.Interface().(proto.Message))
	return out, err
}

func decodeInterface(t reflect.Type, data any) (reflect.Value, error) {
	out := reflect.New(t).Elem()
	object, _ := data.(map[string]any)
	if t == errorType {
		text, _ := object["error"].(string)
		out.Set(reflect.ValueOf(errors.New(text)))
		return out, nil
	}
	tag, _ := object["type"].(string)
	inner, err := interfaceType(tag)
	if err != nil {
		return reflect.Value{}, err
	}
	value, err := decode(inner, object["value"])
	if err != nil {
		return reflect.Value{}, err
	}
	out.Set(value)
	return out, nil
}

func interfaceType(tag string) (reflect.Type, error) {
	if name, ok := strings.CutPrefix(tag, protoTypePrefix); ok {
		found, err := protoregistry.GlobalTypes.FindMessageByName(protoreflect.FullName(name))
		if err != nil {
			return nil, err
		}
		return reflect.TypeOf(found.Zero().Interface()), nil
	}
	if found := interfaceTypes[tag]; found != nil {
		return found, nil
	}
	return nil, fmt.Errorf("replay: unknown interface value type %q", tag)
}

func decodeStruct(t reflect.Type, data any) (reflect.Value, error) {
	object, ok := data.(map[string]any)
	if !ok {
		return reflect.Value{}, fmt.Errorf("replay: %s wants an object", t)
	}
	out := reflect.New(t).Elem()
	for name, raw := range object {
		declared, ok := t.FieldByName(name)
		if !ok || len(declared.Index) != 1 || !declared.IsExported() {
			return reflect.Value{}, fmt.Errorf("replay: %s has no field %s", t, name)
		}
		value, err := decode(declared.Type, raw)
		if err != nil {
			return reflect.Value{}, fmt.Errorf("%s.%s: %w", t, name, err)
		}
		out.Field(declared.Index[0]).Set(value)
	}
	return out, nil
}

func decodeSequence(t reflect.Type, data any) (reflect.Value, error) {
	if text, ok := data.(string); ok && t.Kind() == reflect.Slice && t.Elem().Kind() == reflect.Uint8 {
		raw, err := base64.StdEncoding.DecodeString(text)
		return reflect.ValueOf(raw).Convert(t), err
	}
	items, ok := data.([]any)
	if !ok {
		return reflect.Value{}, fmt.Errorf("replay: %s wants a list", t)
	}
	out := reflect.New(t).Elem()
	if t.Kind() == reflect.Slice {
		out = reflect.MakeSlice(t, len(items), len(items))
	}
	for i, item := range items {
		value, err := decode(t.Elem(), item)
		if err != nil {
			return reflect.Value{}, err
		}
		out.Index(i).Set(value)
	}
	return out, nil
}

func decodeMap(t reflect.Type, data any) (reflect.Value, error) {
	object, ok := data.(map[string]any)
	if !ok {
		return reflect.Value{}, fmt.Errorf("replay: %s wants an object", t)
	}
	out := reflect.MakeMapWithSize(t, len(object))
	for name, raw := range object {
		key, err := decodeScalar(t.Key(), json.Number(name))
		if t.Key().Kind() == reflect.String {
			key, err = reflect.ValueOf(name).Convert(t.Key()), nil
		}
		if err != nil {
			return reflect.Value{}, err
		}
		value, err := decode(t.Elem(), raw)
		if err != nil {
			return reflect.Value{}, err
		}
		out.SetMapIndex(key, value)
	}
	return out, nil
}

func decodeScalar(t reflect.Type, data any) (reflect.Value, error) {
	switch t.Kind() {
	case reflect.String:
		text, ok := data.(string)
		return reflect.ValueOf(text).Convert(t), wantKind(ok, t)
	case reflect.Bool:
		flag, ok := data.(bool)
		return reflect.ValueOf(flag).Convert(t), wantKind(ok, t)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		number, _ := data.(json.Number)
		n, err := strconv.ParseInt(number.String(), 10, 64)
		return reflect.ValueOf(n).Convert(t), err
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		number, _ := data.(json.Number)
		n, err := strconv.ParseUint(number.String(), 10, 64)
		return reflect.ValueOf(n).Convert(t), err
	case reflect.Float32, reflect.Float64:
		number, _ := data.(json.Number)
		n, err := strconv.ParseFloat(number.String(), 64)
		return reflect.ValueOf(n).Convert(t), err
	}
	return reflect.Value{}, fmt.Errorf("replay: cannot decode a %s", t)
}

func wantKind(ok bool, t reflect.Type) error {
	if ok {
		return nil
	}
	return fmt.Errorf("replay: wrong JSON kind for %s", t)
}
