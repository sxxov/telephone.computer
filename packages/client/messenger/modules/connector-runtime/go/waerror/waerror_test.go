package waerror

import (
	"errors"
	"fmt"
	"testing"

	"go.mau.fi/whatsmeow"
)

// A server error's code is read from where whatsmeow writes it; any other
// error, or a server error without a code, has none.
func TestServerCodeIsTheCodeWhatsmeowAppends(t *testing.T) {
	t.Parallel()
	for _, test := range []struct {
		err  error
		want string
	}{
		{fmt.Errorf("%w %d", whatsmeow.ErrServerReturnedError, 429), "429"},
		{fmt.Errorf("send: %w", fmt.Errorf("%w %d", whatsmeow.ErrServerReturnedError, 500)), "500"},
		{whatsmeow.ErrServerReturnedError, ""},
		{fmt.Errorf("%w %d", whatsmeow.ErrServerReturnedError, 60123456789), ""},
		{fmt.Errorf("%w 429", whatsmeow.ErrIQRateOverLimit), ""},
		{errors.New("server returned error 429"), ""},
		{nil, ""},
	} {
		if got := ServerCode(test.err); got != test.want {
			t.Errorf("ServerCode(%v) = %q, want %q", test.err, got, test.want)
		}
	}
}
