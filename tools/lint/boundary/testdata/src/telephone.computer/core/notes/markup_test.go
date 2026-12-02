package notes

import (
	"testing"

	"telephone.computer/core/bridge/markup"
)

// A test makes no markup through Scan either: a row it reads back went through database/sql.
func TestMarkup(t *testing.T) {
	var h markup.HTML
	_ = h.Scan("<i>x</i>") // want `HTML.Scan makes markup that markup.Sanitize never saw`
}
