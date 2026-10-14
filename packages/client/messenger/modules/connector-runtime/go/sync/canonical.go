package sync

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strconv"
)

// object is one JSON object of a frame or event. Keys are written sorted, so
// an encoded value is the canonical JSON the API and worker hash (target §8:
// platform/digest canonicalJson): sorted keys, no whitespace, strings escaped
// as JSON.stringify escapes them.
type object map[string]any

// windowDigestDomain is WINDOW_DIGEST_DOMAIN of the job stream contract: the
// window digest is SHA-256 over it, a NUL byte and the canonical JSON array
// of the window's source message events in stream order.
const windowDigestDomain = "window.v1"

// appendCanonical writes value as canonical JSON. Values are the ones events
// and frames hold: objects, arrays, strings, integers, booleans and nil.
func appendCanonical(out []byte, value any) []byte {
	switch typed := value.(type) {
	case nil:
		return append(out, "null"...)
	case string:
		return appendJSONString(out, typed)
	case bool:
		return strconv.AppendBool(out, typed)
	case int:
		return strconv.AppendInt(out, int64(typed), 10)
	case int64:
		return strconv.AppendInt(out, typed, 10)
	case object:
		keys := make([]string, 0, len(typed))
		for key := range typed {
			keys = append(keys, key)
		}
		slices.Sort(keys)
		out = append(out, '{')
		for index, key := range keys {
			if index > 0 {
				out = append(out, ',')
			}
			out = appendJSONString(out, key)
			out = append(out, ':')
			out = appendCanonical(out, typed[key])
		}
		return append(out, '}')
	case []object:
		out = append(out, '[')
		for index, item := range typed {
			if index > 0 {
				out = append(out, ',')
			}
			out = appendCanonical(out, item)
		}
		return append(out, ']')
	case []string:
		out = append(out, '[')
		for index, item := range typed {
			if index > 0 {
				out = append(out, ',')
			}
			out = appendJSONString(out, item)
		}
		return append(out, ']')
	case rawJSON:
		return append(out, typed...)
	default:
		panic(fmt.Sprintf("sync: no canonical JSON for %T", value))
	}
}

// rawJSON is JSON already encoded, such as a context result from the store.
type rawJSON []byte

// appendJSONString escapes as JSON.stringify does: quote, backslash and
// control characters only. Invalid UTF-8 becomes U+FFFD, as it would after
// crossing a JSON boundary.
func appendJSONString(out []byte, value string) []byte {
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
				out = append(out, '\\', 'u', '0', '0', "0123456789abcdef"[char>>4], "0123456789abcdef"[char&0xf])
			} else {
				out = append(out, string(char)...)
			}
		}
	}
	return append(out, '"')
}

func encode(value any) []byte {
	return appendCanonical(nil, value)
}

// windowDigest is the digest of a window whose events encode as encoded, in order.
func windowDigest(encoded [][]byte) string {
	digest := sha256.New()
	digest.Write([]byte(windowDigestDomain))
	digest.Write([]byte{0, '['})
	for index, event := range encoded {
		if index > 0 {
			digest.Write([]byte{','})
		}
		digest.Write(event)
	}
	digest.Write([]byte{']'})
	return hex.EncodeToString(digest.Sum(nil))
}
