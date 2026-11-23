package replica

import (
	"fmt"
	"time"
)

// ErrNotHeld is why Hold refuses: the bucket did not take the copy of a user's tenant file within LandedWithin. The
// change stands, and a retry copies the file again.
var ErrNotHeld = fmt.Errorf("the server's backup did not take this change within %d seconds, and the change stands: "+
	"call again", int64(LandedWithin/time.Second))
