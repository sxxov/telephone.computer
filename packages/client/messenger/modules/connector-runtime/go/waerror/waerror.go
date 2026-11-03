// Package waerror reads what whatsmeow's errors carry beyond the sentinel
// they wrap. It imports whatsmeow only, so a release build's send policy and
// a recorder build's recorder read an error the same way.
package waerror

import (
	"errors"
	"strconv"
	"strings"

	"go.mau.fi/whatsmeow"
)

// ServerCode is the code WhatsApp answered a message with, for an error that
// wraps whatsmeow.ErrServerReturnedError ("429" for a rate limit), or "" for
// any other error. whatsmeow carries the code only at the end of the error's
// text ("%w %d", in send.go and sendfb.go).
func ServerCode(err error) string {
	if !errors.Is(err, whatsmeow.ErrServerReturnedError) {
		return ""
	}
	text := err.Error()
	code, parseErr := strconv.Atoi(text[strings.LastIndexByte(text, ' ')+1:])
	if parseErr != nil || code < 100 || code > 999 {
		return ""
	}
	return strconv.Itoa(code)
}
