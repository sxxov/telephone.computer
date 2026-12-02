package sensitive

import (
	"fmt"
	"io"
	"log/slog"
)

// Redacted is what every sensitive value prints, logs and encodes as.
const Redacted = "[redacted]"

// redacted gives sensitive values their printing and encoding methods.
type redacted struct{}

// String implements fmt.Stringer.
func (redacted) String() string { return Redacted }

// GoString implements fmt.GoStringer, for %#v.
func (redacted) GoString() string { return Redacted }

// Format implements fmt.Formatter, so every verb and flag that fmt hands a value's methods prints Redacted.
func (redacted) Format(state fmt.State, _ rune) {
	_, _ = io.WriteString(state, Redacted) // fmt's State writes to its own buffer, which never fails; Format returns none.
}

// MarshalJSON implements json.Marshaler.
func (redacted) MarshalJSON() ([]byte, error) { return []byte(`"` + Redacted + `"`), nil }

// MarshalText implements encoding.TextMarshaler, for encoders and loggers that prefer it.
func (redacted) MarshalText() ([]byte, error) { return []byte(Redacted), nil }

// LogValue implements slog.LogValuer.
func (redacted) LogValue() slog.Value { return slog.StringValue(Redacted) }
