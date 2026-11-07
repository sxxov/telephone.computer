package synthetic

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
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
// gids and supplementary groups, no_new_privs, its effective and permitted capabilities (hexadecimal masks), and its
// core file limit; whether it is undumpable, which the kernel shows by making /proc/<pid>'s files root's while the
// process runs as another user; then of the entries in its data directory, how many there are, and how many another
// user owns or may read.
type Process struct {
	UID, GID, Groups, NoNewPrivs, CapEff, CapPrm, CoreLimit string
	Undumpable                                              bool
	Entries, Exposed                                        int
}

func (p Process) String() string {
	return fmt.Sprintf("uid %s, gid %s, groups [%s], no_new_privs %s, capabilities %s effective, %s permitted, "+
		"core file limit %s, undumpable %t; %d of %d data entries exposed",
		p.UID, p.GID, p.Groups, p.NoNewPrivs, p.CapEff, p.CapPrm, p.CoreLimit, p.Undumpable, p.Exposed, p.Entries)
}

// Hardened fails unless the server runs as server/harden makes it: no uid, gid or group of root's, no capability
// effective or permitted, a core file limit of 0, soft and hard, and undumpable. It names each that is not.
func (p Process) Hardened() error {
	var problems []error
	if !Rootless(p.UID) {
		problems = append(problems, fmt.Errorf("uids %q: root's, or none read", p.UID))
	}
	if !Rootless(p.GID) {
		problems = append(problems, fmt.Errorf("gids %q: root's, or none read", p.GID))
	}
	if slices.Contains(strings.Fields(p.Groups), "0") {
		problems = append(problems, fmt.Errorf("groups %q: root's", p.Groups))
	}
	if !none(p.CapEff) || !none(p.CapPrm) {
		problems = append(problems, fmt.Errorf("capabilities %q effective and %q permitted, want none", p.CapEff,
			p.CapPrm))
	}
	if limit := strings.Fields(p.CoreLimit); len(limit) < 2 || limit[0] != "0" || limit[1] != "0" {
		problems = append(problems, fmt.Errorf("core file limit %q, want 0", p.CoreLimit))
	}
	if !p.Undumpable {
		problems = append(problems, errors.New("dumpable: /proc/<pid>'s files are not root's, want undumpable"))
	}
	return errors.Join(problems...)
}

// Rootless is whether ids, an id list as /proc/<pid>/status writes it, was read and holds no id of root's.
func Rootless(ids string) bool {
	fields := strings.Fields(ids)
	return len(fields) > 0 && !slices.Contains(fields, "0")
}

// none is whether a capability mask, as /proc/<pid>/status writes it in hexadecimal, holds no capability.
func none(mask string) bool {
	n, err := strconv.ParseUint(mask, 16, 64)
	return err == nil && n == 0
}

// Unexposed fails unless no entry of the data directory is another user's or readable by one.
func (p Process) Unexposed() error {
	if p.Exposed != 0 || p.Entries == 0 {
		return fmt.Errorf("%d of %d data entries exposed, want 0 of some", p.Exposed, p.Entries)
	}
	return nil
}

// Waited is the agent's wait answer: the server's last /healthz, how long the wait took, the server's memory and
// process then, its monitor's process, and the machine's volume.
type Waited struct {
	Healthz string
	Took    time.Duration
	Memory  Memory
	Process Process
	Monitor Process
	Volume  Volume
}

// Purged is the agent's purge answer: the prefix, how many copies it removed, and how many the bucket lists under it
// after.
type Purged struct {
	Prefix       string
	Copies, Left int
}

// Deployment is the agent's deployment answer: whether the bucket keeps old versions, as S3 names it, which must be
// empty; and the names of the variables the server's environment sets that are neither config's, a tuning variable's
// nor Fly's own, which the drill prints.
type Deployment struct {
	Versioning string
	Others     []string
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
