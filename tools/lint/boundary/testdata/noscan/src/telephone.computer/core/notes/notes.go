// Package notes reaches the markup with no HTML.Scan, so the run on it fails rather than refusing nothing.
package notes

import "telephone.computer/core/bridge/markup"

func Markup() markup.HTML { return markup.Sanitize("<b>bold</b>") }
