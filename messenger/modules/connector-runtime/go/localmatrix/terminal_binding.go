package localmatrix

import (
	"encoding/binary"
	"errors"
	"strings"
	"unicode/utf8"
)

const terminalLookupDomain = "telephone.terminal-lookup.lp1"
const terminalBindingDomain = "telephone.terminal-binding.lp1"
const terminalMembersDomain = "telephone.terminal-members.lp1"

// This framing is confined to the three versioned native terminal bindings.
func encodeTerminalFields(domain string, fields []string) ([]byte, error) {
	if (domain != terminalLookupDomain && domain != terminalBindingDomain && domain != terminalMembersDomain) || len(fields) < 1 || len(fields) > 1401 {
		return nil, errors.New("invalid terminal framing")
	}
	length := len(domain) + 1 + 4
	for _, field := range fields {
		if len(field) > 4096 || !utf8.ValidString(field) || strings.ContainsRune(field, '\x00') {
			return nil, errors.New("invalid terminal field")
		}
		length += 4 + len(field)
		if length > 256*1024 {
			return nil, errors.New("terminal binding exceeds budget")
		}
	}
	output := make([]byte, length)
	copy(output, domain)
	offset := len(domain) + 1
	binary.BigEndian.PutUint32(output[offset:], uint32(len(fields)))
	offset += 4
	for _, field := range fields {
		binary.BigEndian.PutUint32(output[offset:], uint32(len(field)))
		offset += 4
		copy(output[offset:], field)
		offset += len(field)
	}
	return output, nil
}
