// Package sensitive is a stub of shared/sensitive's shape: values that print as [redacted], and two package
// functions that reveal them.
package sensitive

const Redacted = "[redacted]"

type Text struct{ reveal func() string }

type Media struct{ reveal func() []byte }

func NewText(text string) Text           { return Text{reveal: func() string { return text }} }
func NewMedia(bytes []byte) Media        { return Media{reveal: func() []byte { return bytes }} }
func (Text) String() string              { return Redacted }
func RevealText(text Text) string        { return text.reveal() }
func RevealMedia(media Media) []byte     { return media.reveal() }
func internalUse(text Text) string       { return RevealText(text) } // the package itself defines how
func length(texts []Text) (n int)        { return len(texts) }
