//go:build recorder || ios

package recorded

import "telephone.computer/core/replay" // want `telephone.computer/core/replay records: outside it, only a file that needs the recorder build tag may import it`

var Either = replay.Name
