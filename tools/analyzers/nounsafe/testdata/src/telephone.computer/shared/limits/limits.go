package limits

import "unsafe" // want `imports unsafe, which reaches past unexported fields`

// Size is a shared package's unsafe use: banned, even when harmless, since the analyzer cannot tell.
const Size = unsafe.Sizeof(int64(0))
