package api

import "unsafe" // want `imports unsafe`

// A hand-written file beside generated ones is first-party: the header decides, not the folder.
var Hand = unsafe.Sizeof(Raw)
