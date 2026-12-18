// Package digest derives identities from values, the same way wherever the core or the server computes them: SHA-256
// over a domain, a NUL byte and the value's canonical JSON, in lowercase hex. Chat keys, canonical chat ids and window
// keys are digests, and so is every other identity either side hashes, each under a domain of its own.
// Provider protocols with their own encoding use a separate function here.
package digest

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strconv"
	"unicode/utf8"
)

// Sum is the digest of value under domain, one of the Domain constants. A value is nil, a string, a bool, an int or
// int64, or a []string, []any or map[string]any of values. Anything else is a programming error, and Sum panics.
func Sum(domain Domain, value any) string {
	hash := sha256.New()
	hash.Write([]byte(domain))
	hash.Write([]byte{0})
	hash.Write(appendCanonical(nil, value))
	return hex.EncodeToString(hash.Sum(nil))
}

// SumBytes is the digest of b's exact bytes under domain: Sum of their lowercase hex. A string's invalid UTF-8 reads as
// U+FFFD in Sum, so bytes that need not be UTF-8 (an encoded message, a file) are summed here, where every byte counts.
func SumBytes(domain Domain, b []byte) string {
	return Sum(domain, hex.EncodeToString(b))
}

// appendCanonical writes value as canonical JSON: no white space, object keys sorted by their bytes (code point
// order), integers in decimal, and strings escaped as described at appendString.
func appendCanonical(out []byte, value any) []byte {
	switch typed := value.(type) {
	case nil:
		return append(out, "null"...)
	case string:
		return appendString(out, typed)
	case bool:
		return strconv.AppendBool(out, typed)
	case int:
		return strconv.AppendInt(out, int64(typed), 10)
	case int64:
		return strconv.AppendInt(out, typed, 10)
	case []string:
		out = append(out, '[')
		for index, item := range typed {
			if index > 0 {
				out = append(out, ',')
			}
			out = appendString(out, item)
		}
		return append(out, ']')
	case []any:
		out = append(out, '[')
		for index, item := range typed {
			if index > 0 {
				out = append(out, ',')
			}
			out = appendCanonical(out, item)
		}
		return append(out, ']')
	case map[string]any:
		return appendObject(out, typed)
	default:
		panic(fmt.Sprintf("digest: no canonical JSON for %T", value))
	}
}

func appendObject(out []byte, object map[string]any) []byte {
	keys := make([]string, 0, len(object))
	for key := range object {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	out = append(out, '{')
	for index, key := range keys {
		if index > 0 {
			out = append(out, ',')
		}
		out = appendString(out, key)
		out = append(out, ':')
		out = appendCanonical(out, object[key])
	}
	return append(out, '}')
}

// appendString escapes only the quote, the backslash and characters below U+0020, with the short forms \b, \f, \n,
// \r and \t and lowercase \u00xx otherwise. Every other character is written as UTF-8, and each byte of invalid UTF-8
// as U+FFFD: a value that crossed a protobuf or JSON boundary is valid UTF-8 already.
func appendString(out []byte, value string) []byte {
	const hexDigits = "0123456789abcdef"
	out = append(out, '"')
	for _, char := range value {
		switch char {
		case '"':
			out = append(out, '\\', '"')
		case '\\':
			out = append(out, '\\', '\\')
		case '\b':
			out = append(out, '\\', 'b')
		case '\f':
			out = append(out, '\\', 'f')
		case '\n':
			out = append(out, '\\', 'n')
		case '\r':
			out = append(out, '\\', 'r')
		case '\t':
			out = append(out, '\\', 't')
		default:
			if char < 0x20 {
				out = append(out, '\\', 'u', '0', '0', hexDigits[char>>4], hexDigits[char&0xf])
			} else {
				out = utf8.AppendRune(out, char)
			}
		}
	}
	return append(out, '"')
}
