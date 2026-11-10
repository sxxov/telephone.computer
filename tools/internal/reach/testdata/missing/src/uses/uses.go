// Package uses reaches the renamed methods, so the run on it fails rather than refusing nothing.
package uses

import "methods"

func Uses(t methods.T) { t.Worth() }
