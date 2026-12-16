//go:build replay

package whatsapp

import _ "embed" // ReplayCase's bytes

// ReplayCase is the case the replay build's account plays (core/replay/account): pairing-history, a link and the recent
// chats that arrive, until the recording proposal 0045 scripts lands. go:embed reaches only its own package's files,
// so the case is embedded here, in a file only the replay build compiles.
//
//go:embed testdata/pairing-history/recording.jsonl
var ReplayCase []byte
