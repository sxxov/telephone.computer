// Package sensitive holds raw content on the server: message text, media, and anything that may echo them, such as
// an upstream error body. It holds the server's secrets too: a credential a request carries, or a key from its
// configuration. The server and core hold push doorbells here as identifiers. The core also holds an Err for an
// error bridgev2 returns, which can quote a network's text and ids, on its way to the apps. A value prints, logs and
// encodes as [redacted] however it is reached: through
// fmt, log, log/slog, encoding/json or an encoding.TextMarshaler, directly or inside another value. encoding/gob
// refuses it.
//
// Wrapping is allowed anywhere. The only ways back are RevealText, RevealMedia, RevealSecret and RevealIdentifier. They are functions,
// not methods, so that no interface or type constraint can reach them: every unwrap names one of them. No method of
// this package returns what a value holds; Len returns only a length. An Err is the one value that keeps another:
// errors.Is sees the error it wraps, and errors.As and errors.AsType hand it back only into a target of a concrete
// type the caller names, such as *url.Error; a target of an interface, which names no type, is refused. A concrete
// type's error may still quote content, in its text or its fields (a *strconv.NumError keeps its input), and only
// review keeps code that names one from printing it.
//
// No two of the types share a shape, so none converts into another: a Text is never a Secret, nor a Secret a Text.
//
// The types alone cannot stop a determined caller, so an analyzer enforces the rest:
//   - RevealText and RevealMedia are used only in the content path, and RevealSecret only in the packages that check or
//     use a credential, which tools/internal/scope lists as ContentPath and SecretReaders (and each here, by Len);
//   - every error that leaves the content path and was made outside it is an Err (tools/analyzers/sensitive/errs.go,
//     a first cut that names what it misses);
//   - first-party code under server/ and shared/ uses no unsafe, reflect.NewAt, reflect.Value.UnsafePointer or
//     reflect.Value.UnsafeAddr. With them, a caller can read a value's closure field and call it, unsafe import or not.
package sensitive

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"reflect"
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
	_, _ = io.WriteString(state, Redacted) // fmt keeps its own write errors; there is nothing to return to.
}

// MarshalJSON implements json.Marshaler.
func (redacted) MarshalJSON() ([]byte, error) { return []byte(`"` + Redacted + `"`), nil }

// MarshalText implements encoding.TextMarshaler, for encoders and loggers that prefer it.
func (redacted) MarshalText() ([]byte, error) { return []byte(Redacted), nil }

// LogValue implements slog.LogValuer.
func (redacted) LogValue() slog.Value { return slog.StringValue(Redacted) }

// Text is raw text: a message's body or caption, a prompt, a model's output, an upstream error body. The zero Text is
// empty.
type Text struct {
	redacted
	// reveal is a closure so that the printers that walk a value by reflection, where they cannot call its methods
	// (fmt inside an unexported field or for a verb it rejects, %p, %w on a non-error), print the func's address and
	// not the text. Reflection can still reach the text through reflect.NewAt on this field's address, which the
	// analyzer bans (see the package doc). A func field also makes Text incomparable, so neither == nor a map key can
	// test content outside RevealText.
	reveal func() string
}

// NewText wraps text.
func NewText(text string) Text { return Text{reveal: func() string { return text }} }

// RevealText returns the text. Only the content path (scope.ContentPath) may call it.
func RevealText(text Text) string {
	if text.reveal == nil {
		return ""
	}
	return text.reveal()
}

// Len is the text's length in bytes, for bounds checked outside the content path.
func (text Text) Len() int { return len(RevealText(text)) }

// Media is raw media bytes: an attachment on its way to the model, unparsed. The zero Media is empty.
type Media struct {
	redacted
	// reveal is a closure for the reasons Text's is.
	reveal func() []byte
}

// NewMedia wraps bytes without copying them, so the caller hands over bytes it owns and never touches again: never a
// pooled or reused buffer, or another request's bytes could appear in this Media.
func NewMedia(bytes []byte) Media { return Media{reveal: func() []byte { return bytes }} }

// RevealMedia returns the bytes, not a copy: the caller must not change them. Only the content path
// (scope.ContentPath) may call it.
func RevealMedia(media Media) []byte {
	if media.reveal == nil {
		return nil
	}
	return media.reveal()
}

// Len is the media's size in bytes, so admission can check window.MediaBytesMax without revealing it.
func (media Media) Len() int { return len(RevealMedia(media)) }

// Secret is a credential: an ID token or a nonce a request carries, or a key from the server's configuration. The
// server never logs or prints one, and keeps one only as its digest (shared/digest). The zero Secret is empty.
type Secret struct {
	redacted
	// credential is a closure for the reasons Text's reveal is. Its name differs from Text's field, so the two types
	// differ in shape and neither converts into the other.
	credential func() string
}

// NewSecret wraps a credential.
func NewSecret(secret string) Secret { return Secret{credential: func() string { return secret }} }

// RevealSecret returns the credential. Only the packages that check or use one (scope.SecretReaders) may call it.
func RevealSecret(secret Secret) string {
	if secret.credential == nil {
		return ""
	}
	return secret.credential()
}

// Len is the credential's length in bytes, so code that may not reveal it can still tell whether one is set.
func (secret Secret) Len() int { return len(RevealSecret(secret)) }

// Identifier is an opaque value such as a push doorbell, which also carries a secret when it is a challenge.
// The zero Identifier is empty.
type Identifier struct {
	redacted
	// identifier is a closure for the reasons Text's reveal is. Its name keeps the type distinct from Text and Secret.
	identifier func() string
}

// NewIdentifier wraps an identifier.
func NewIdentifier(id string) Identifier { return Identifier{identifier: func() string { return id }} }

// RevealIdentifier returns the identifier for encoding or decoding a push.
func RevealIdentifier(id Identifier) string {
	if id.identifier == nil {
		return ""
	}
	return id.identifier()
}

// Err is an error that may quote raw content: one that a dependency, the standard library or an upstream returned to
// the content path, such as a decoder's, which can quote its input, or that bridgev2 returned to the core. It prints,
// logs and encodes as Redacted, however it is reached, and has no Unwrap: errors.Is and errors.As still see the error
// it wraps, so a caller can tell a deadline from a refusal without its text ever reaching a log. The zero Err wraps
// nothing.
type Err struct {
	redacted
	// wrapped is a closure for the reasons Text's reveal is: an error of a value type, such as xml.UnmarshalError,
	// prints by reflection what it quotes, and == on two Errs would compare their errors.
	wrapped func() error
}

// NewErr wraps err, which may quote content, or returns nil for a nil err.
func NewErr(err error) error {
	if err == nil {
		return nil
	}
	return &Err{wrapped: func() error { return err }}
}

// Error implements error.
func (*Err) Error() string { return Redacted }

// Is reports whether the wrapped error is target, or wraps it, for errors.Is.
func (e *Err) Is(target error) bool { return errors.Is(e.cause(), target) }

// As finds the first error in the wrapped error's chain that matches target, for errors.As and errors.AsType, when
// target, a non-nil pointer as they ensure, points to a concrete type. It refuses a pointer to an interface: that names
// no type, and would take whichever error in the chain first has the interface's methods, whose text prints.
func (e *Err) As(target any) bool {
	if reflect.TypeOf(target).Elem().Kind() == reflect.Interface {
		return false
	}
	return errors.As(e.cause(), target)
}

// cause is the wrapped error, or nil for the zero Err.
func (e *Err) cause() error {
	if e.wrapped == nil {
		return nil
	}
	return e.wrapped()
}
