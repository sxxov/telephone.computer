// Package sensitive is a stub of shared/sensitive's shape: values that print as [redacted], and the package functions
// that reveal them, one of them a reveal no analyzer rule names yet; and an error that wraps another and prints
// [redacted].
package sensitive

const Redacted = "[redacted]"

type Text struct{ reveal func() string }

type Media struct{ reveal func() []byte }

type Secret struct{ credential func() string }

type Identifier struct{ identifier func() string }

func NewText(text string) Text              { return Text{reveal: func() string { return text }} }
func NewMedia(bytes []byte) Media           { return Media{reveal: func() []byte { return bytes }} }
func NewSecret(secret string) Secret        { return Secret{credential: func() string { return secret }} }
func (Text) String() string                 { return Redacted }
func (t Text) CountBytes() int              { return len(t.reveal()) }
func RevealText(text Text) string           { return text.reveal() }
func RevealMedia(media Media) []byte        { return media.reveal() }
func RevealSecret(secret Secret) string     { return secret.credential() }
func RevealIdentifier(id Identifier) string { return id.identifier() }
func RevealNewer(text Text) string          { return text.reveal() }
func internalUse(text Text) string          { return RevealText(text) } // the package itself defines how
func length(texts []Text) (n int)           { return len(texts) }

// Err wraps an error made elsewhere; it prints [redacted].
type Err struct{ err error }

func WrapErr(err error) error { return Err{err: err} }
func (Err) Error() string     { return Redacted }
