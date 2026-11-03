package synthetic

import (
	"context"
	"time"
)

// What the drill (tools/drill) and its agent on a Fly machine (tools/drill/agent) share: the defaults of their flags,
// the agent's answers, one JSON object per command, and how both wait.
const (
	// Prefix starts every drill's run name, which is its bucket prefix: the agent acts on no other.
	Prefix = "drill-"
	// Tenants is how many tenant files a run seeds unless told otherwise, and Deleted how many of them belong to
	// deleted users.
	Tenants, Deleted = 5000, 50
	// ProbeAddr is where the agent's probe server listens on the restored machine.
	ProbeAddr = ":8081"
)

// Memory is the server's resident memory now and at its peak, from /proc/<pid>/status.
type Memory struct {
	RSS, Peak string
}

// Volume is what the agent sees of the machine: the /proc/mounts line of the server's data directory, whose options
// say whether modification times are written lazily, and the kernel's release.
type Volume struct {
	Mount, Kernel string
}

// Waited is the agent's wait answer: the server's last /healthz, how long the wait took, the server's memory then, and
// the machine's volume.
type Waited struct {
	Healthz string
	Took    time.Duration
	Memory  Memory
	Volume  Volume
}

// Purged is the agent's purge answer: the prefix, how many copies it removed, and how many the bucket lists under it
// after.
type Purged struct {
	Prefix       string
	Copies, Left int
}

// Poll calls done every interval, the first time at once, until it reports true, fails, or ctx ends.
func Poll(ctx context.Context, interval time.Duration, done func() (bool, error)) error {
	for {
		ok, err := done()
		if ok || err != nil {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(interval):
		}
	}
}
