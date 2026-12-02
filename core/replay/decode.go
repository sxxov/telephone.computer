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

	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
)

// decode is the codec's reading half: what encode wrote, read back into the type it came from.

// decodeJSON reads JSON into plain data, keeping numbers exact.
func decodeJSON(raw []byte) (any, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var out any
	err := decoder.Decode(&out)
	return out, err
}

// decode reads plain data (from decodeJSON) back into a value of type t.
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
	case reflect.Invalid, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr, reflect.Float32,
		reflect.Float64, reflect.Complex64, reflect.Complex128, reflect.Chan, reflect.Func, reflect.String,
		reflect.UnsafePointer:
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
	inner, err := findInterfaceType(tag)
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

func findInterfaceType(tag string) (reflect.Type, error) {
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
		return reflect.ValueOf(text).Convert(t), checkKind(ok, t)
	case reflect.Bool:
		flag, ok := data.(bool)
		return reflect.ValueOf(flag).Convert(t), checkKind(ok, t)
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
	case reflect.Invalid, reflect.Uintptr, reflect.Complex64, reflect.Complex128, reflect.Array, reflect.Chan,
		reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice, reflect.Struct,
		reflect.UnsafePointer:
	}
	return reflect.Value{}, fmt.Errorf("replay: cannot decode a %s", t)
}

func checkKind(ok bool, t reflect.Type) error {
	if ok {
		return nil
	}
	return fmt.Errorf("replay: wrong JSON kind for %s", t)
}
