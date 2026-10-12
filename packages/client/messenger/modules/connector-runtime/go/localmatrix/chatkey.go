package localmatrix

import (
	"crypto/sha256"
	"encoding/hex"
	"hash"
	"strconv"
)

const chatKeyDomain = "chat_key.v1"

// ChatKey is the chat key of target §3: digest("chat_key.v1", [network,
// accountId, realmId, conversationId]) with no realm. It is SHA-256 over the
// domain, a NUL byte and the canonical JSON of the identity tuple, written
// exactly as JavaScript's JSON.stringify writes it, so the device and the
// server derive the same key.
func ChatKey(network, accountID, conversationID string) string {
	digest := sha256.New()
	digest.Write([]byte(chatKeyDomain))
	digest.Write([]byte{0, '['})
	writeJSONString(digest, network)
	digest.Write([]byte{','})
	writeJSONString(digest, accountID)
	digest.Write([]byte(",null,"))
	writeJSONString(digest, conversationID)
	digest.Write([]byte{']'})
	return hex.EncodeToString(digest.Sum(nil))
}

// writeJSONString follows JSON.stringify: it escapes quote, backslash and
// control characters only. Invalid UTF-8 is written as U+FFFD, as it would be
// after the value crossed a JSON boundary.
func writeJSONString(digest hash.Hash, value string) {
	out := make([]byte, 0, len(value)+2)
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
				hexCode := strconv.FormatInt(int64(char), 16)
				out = append(out, '\\', 'u', '0', '0')
				if len(hexCode) == 1 {
					out = append(out, '0')
				}
				out = append(out, hexCode...)
			} else {
				out = append(out, string(char)...)
			}
		}
	}
	out = append(out, '"')
	digest.Write(out)
}
