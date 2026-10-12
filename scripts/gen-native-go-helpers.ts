// Fixed Go helpers appended to every generated dispatcher. Each decoder
// checks the JSON token kind first, because encoding/json leaves a value
// unchanged when it decodes null.
export const goHelpers = `type nativeFields map[string]json.RawMessage

func nativeObject(raw json.RawMessage) (nativeFields, bool) {
	var fields nativeFields
	if len(raw) == 0 || raw[0] != '{' || json.Unmarshal(raw, &fields) != nil {
		return nil, false
	}
	return fields, true
}

func (fields nativeFields) has(keys ...string) bool {
	for _, key := range keys {
		if _, ok := fields[key]; !ok {
			return false
		}
	}
	return true
}

func nativeArray(raw json.RawMessage) ([]json.RawMessage, bool) {
	var items []json.RawMessage
	if len(raw) == 0 || raw[0] != '[' || json.Unmarshal(raw, &items) != nil {
		return nil, false
	}
	return items, true
}

func nativeString(raw json.RawMessage) (string, bool) {
	var value string
	if len(raw) == 0 || raw[0] != '"' || json.Unmarshal(raw, &value) != nil {
		return "", false
	}
	return value, true
}

func nativeInteger(raw json.RawMessage) (int64, bool) {
	var value int64
	if len(raw) == 0 || (raw[0] != '-' && (raw[0] < '0' || raw[0] > '9')) || json.Unmarshal(raw, &value) != nil {
		return 0, false
	}
	return value, true
}

func nativeBool(raw json.RawMessage) (bool, bool) {
	var value bool
	if len(raw) == 0 || (raw[0] != 't' && raw[0] != 'f') || json.Unmarshal(raw, &value) != nil {
		return false, false
	}
	return value, true
}

func nativeNull(raw json.RawMessage) bool {
	return string(raw) == "null"
}

// nativeLength counts UTF-16 code units, as the TS schemas do.
func nativeLength(value string, low, high int) bool {
	if !utf8.ValidString(value) {
		return false
	}
	units := 0
	for _, char := range value {
		units++
		if char > 0xFFFF {
			units++
		}
	}
	return units >= low && (high < 0 || units <= high)
}

func nativeOneOf(value string, options ...string) bool {
	for _, option := range options {
		if value == option {
			return true
		}
	}
	return false
}

func nativeEncode[T any](value T, valid func(T) bool) (string, error) {
	if !valid(value) {
		return "", errNativeResponse
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return "", fmt.Errorf("encode native response: %w", err)
	}
	return string(encoded), nil
}
`.split("\n");
