//go:build replay || ios

package recorded

import "telephone.computer/core/replay" // want "telephone.computer/core/replay records and replays: outside it, only a file that needs the recorder or the replay build tag may import it"

var ReplayOrIOS = replay.Name
