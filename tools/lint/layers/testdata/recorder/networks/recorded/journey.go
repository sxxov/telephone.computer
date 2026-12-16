//go:build recorder || replay

package recorded

import "telephone.computer/core/replay" // only the recorder or the replay build compiles this file

var Journey = replay.Name
