package store

import "unsafe"

// The core is outside the rule's scope: no sensitive value lives there.
const Size = unsafe.Sizeof(int64(0))
