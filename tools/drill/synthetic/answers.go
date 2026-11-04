package synthetic

import (
	"context"
	"fmt"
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

// Process is how the server runs (server/harden), as the kernel lists it in /proc/<pid>/status and limits: its uids,
// gids, supplementary groups and no_new_privs, and its core file limit; then of the entries in its data directory,
// how many there are, and how many another user owns or may read.
type Process struct {
	UID, GID, Groups, NoNewPrivs, CoreLimit string
	Entries, Exposed                        int
}

func (p Process) String() string {
	return fmt.Sprintf("uid %s, gid %s, groups [%s], no_new_privs %s, core file limit %s; %d of %d data entries exposed",
		p.UID, p.GID, p.Groups, p.NoNewPrivs, p.CoreLimit, p.Exposed, p.Entries)
}

// Waited is the agent's wait answer: the server's last /healthz, how long the wait took, the server's memory and
// process then, and the machine's volume.
type Waited struct {
	Healthz string
	Took    time.Duration
	Memory  Memory
	Process Process
	Volume  Volume
}

// Purged is the agent's purge answer: the prefix, how many copies it removed, and how many the bucket lists under it
// after.
type Purged struct {
	Prefix       string
	Copies, Left int
}

// Deployment is the agent's deployment answer: whether the bucket keeps old versions, as S3 names it, and which of
// server/config's Runtime variables the server's environment sets. Both must be empty.
type Deployment struct {
	Versioning string
	Runtime    []string
}

// Provoked is the agent's provoke answer: what the step did, a phrase each.
type Provoked struct {
	Did []string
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
