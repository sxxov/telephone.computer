package bridge

import (
	"errors"
	"fmt"
)

// errNoMedia fails a media call: media reaches the apps from the network on demand, through content URIs this side
// mints for bridgev2's direct media, and is never uploaded here. The one media this side serves is a file the user
// sends from this device (DownloadMedia).
var errNoMedia = fmt.Errorf("media is fetched from the network on demand: %w", errors.ErrUnsupported)

// errNotOurs is a room, event or content URI this side never minted.
var errNotOurs = errors.New("an id this side never minted")
