// Command agent is the restore drill's hands on a Fly machine (tools/cmd/drill uploads it and runs it over fly ssh). It
// reads the configuration of the server running beside it from /proc, so it acts on exactly that server's data
// directory and replica, and only if that replica is a drill's own prefix, then acts as the server's user, and prints
// one JSON object per command (tools/cmd/drill/synthetic's answers). Its flags default to synthetic's Tenants, Deleted
// and ProbeAddr.
//
//	agent seed -run R -tenants N -deleted D   write the run's synthetic tenant files and deletion log
//	agent wait -after T                       wait until the server has copied every change made before T
//	agent wait -serving                       wait until the server serves, after any restore
//	agent verify -run R -tenants N -deleted D check the restored data directory and bucket against the run
//	agent purge                               delete every copy under the drill's prefix, and nothing else
//	agent deployment                          say whether the bucket keeps versions, and which other variables are set
//	agent provoke -step slow|late|undo        make the alerts fire, then put the volume back
//	agent crash                               crash the server for real: SIGQUIT, which its monitor reports
//	agent probe -addr A                       serve the proxy probes on A until killed
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"syscall"

	"golang.org/x/sync/errgroup"

	"telephone.computer/server/config"
	"telephone.computer/server/harden"
	"telephone.computer/server/replica"
	"telephone.computer/shared/logging"
	"telephone.computer/tools/cmd/drill/synthetic"
)

// workers is how many files seed and verify handle at once.
const workers = 8

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: agent seed|wait|verify|purge|probe [flags]")
		os.Exit(2)
	}
	out, err := dispatch(ctx, os.Args[1], os.Args[2:])
	if err == nil && out != nil {
		err = json.NewEncoder(os.Stdout).Encode(out)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "agent:", err)
		os.Exit(1)
	}
}

func dispatch(ctx context.Context, command string, args []string) (any, error) {
	flags := flag.NewFlagSet(command, flag.ContinueOnError)
	var run synthetic.Run
	flags.StringVar(&run.Name, "run", "", "the drill's run name")
	flags.IntVar(&run.Tenants, "tenants", synthetic.Tenants, "synthetic tenant files")
	flags.IntVar(&run.Deleted, "deleted", synthetic.Deleted, "of which belong to deleted users")
	after := flags.String("after", "", "wait: until every change before this time (RFC 3339) is copied")
	serving := flags.Bool("serving", false, "wait: until the server serves")
	addr := flags.String("addr", synthetic.ProbeAddr, "probe: the address to listen on")
	step := flags.String("step", "", "provoke: slow, late or undo")
	if err := flags.Parse(args); err != nil {
		return nil, err
	}
	if command == "probe" {
		return nil, probe(ctx, *addr, os.Stdout)
	}
	server, err := findServer()
	if err != nil {
		return nil, err
	}
	if err := checkDrillsOnly(server.config.Replica); err != nil {
		return nil, err
	}
	if err := actAsServer(server); err != nil {
		return nil, err
	}
	switch command {
	case "seed":
		return run.Seed(ctx, server.config.DataDir, workers)
	case "wait":
		return wait(ctx, server, *after, *serving)
	case "verify":
		return verify(ctx, server, run)
	case "purge":
		return purge(ctx, server)
	case "deployment":
		versioning, err := server.openReplica().ReadVersioning(ctx)
		return synthetic.Deployment{Versioning: versioning, Others: server.others}, err
	case "provoke":
		return provoke(ctx, server, *step)
	case "crash":
		// The runtime's own answer to SIGQUIT: it prints every goroutine and ends the process, as a crash does.
		did := fmt.Sprintf("sent SIGQUIT to the server, pid %d, under its monitor, pid %d", server.pid, server.monitor)
		return synthetic.Provoked{Did: []string{did}}, syscall.Kill(server.pid, syscall.SIGQUIT)
	}
	return nil, fmt.Errorf("no command %q", command)
}

// checkDrillsOnly refuses a server whose replica is not a drill's own prefix in a bucket: the agent writes, waits on,
// checks and purges a drill's copy, never the serving machine's.
func checkDrillsOnly(r config.Replica) error {
	if r.Bucket == "" || !strings.HasPrefix(r.Prefix, synthetic.Prefix) {
		return fmt.Errorf("refusing a server whose replica is %s: only a bucket prefix starting %q is a drill's", r,
			synthetic.Prefix)
	}
	return nil
}

func verify(ctx context.Context, s server, run synthetic.Run) (synthetic.VerifyAnswer, error) {
	keys, err := s.openReplica().ListKeys(ctx)
	if err != nil {
		return synthetic.VerifyAnswer{}, err
	}
	v, err := run.Verify(ctx, s.config.DataDir, keys, workers)
	if err != nil {
		return synthetic.VerifyAnswer{}, err
	}
	v.Memory, err = s.readMemory()
	return v, err
}

// removers is how many copies purge removes at once.
const removers = 16

// purge removes every key under the server's prefix, a drill's, then lists the prefix again.
func purge(ctx context.Context, s server) (synthetic.Purged, error) {
	copies := s.openReplica()
	keys, err := copies.ListKeys(ctx)
	if err != nil {
		return synthetic.Purged{}, err
	}
	var g errgroup.Group
	g.SetLimit(removers)
	for _, key := range keys {
		g.Go(func() error { return copies.Remove(ctx, key) })
	}
	err = g.Wait()
	left, listErr := copies.ListKeys(ctx)
	return synthetic.Purged{Prefix: s.config.Replica.Prefix, Copies: len(keys), Left: len(left)}, errors.Join(err, listErr)
}

// actAsServer makes the agent, which fly ssh runs as root, the server's user, with the server's umask, once it has
// read the server's environment: the files it seeds are then the server's own and private, as server/harden makes
// the server's, and the server can open them.
func actAsServer(s server) error {
	syscall.Umask(harden.Umask)
	if os.Geteuid() != 0 || s.uid == 0 {
		return nil
	}
	return harden.DropRoot(s.uid, s.gid)
}

// server is the server process beside the agent and its monitor's, the server's real uid and gid, and which variables
// its environment sets that are neither config's, a tuning variable's nor Fly's own (FLY_*, PRIMARY_REGION), each by
// name. config.Load refuses the server's environment as the server's own boot does, so none of them is one of
// config.Runtime.
type server struct {
	pid, monitor int
	config       config.Config
	uid, gid     int
	others       []string
}

// runsServer is whether process pid runs /server: the server, or its monitor.
func runsServer(pid int) bool {
	exe, err := os.Readlink(fmt.Sprintf("/proc/%d/exe", pid))
	return err == nil && exe == "/server"
}

// readStatus reads process pid's /proc/<pid>/status: each field's value by its name, its runs of space made one.
func readStatus(pid int) (map[string]string, error) {
	text, err := os.ReadFile(fmt.Sprintf("/proc/%d/status", pid))
	fields := map[string]string{}
	for line := range strings.Lines(string(text)) {
		if key, value, ok := strings.Cut(line, ":"); ok {
			fields[key] = strings.Join(strings.Fields(value), " ")
		}
	}
	return fields, err
}

// readProcess reads how the server runs from /proc/<pid>/status and limits, and checks the entries of its data
// directory. The kernel makes /proc/<pid>'s files root's while the process is not dumpable, whoever it runs as, so
// status's owner says whether it is: root's while no uid of the process is.
func (s server) readProcess() (synthetic.Process, error) {
	fields, err := readStatus(s.pid)
	limits, limitsErr := os.ReadFile(fmt.Sprintf("/proc/%d/limits", s.pid))
	statusFile, statErr := os.Stat(fmt.Sprintf("/proc/%d/status", s.pid))
	p := synthetic.Process{
		UID: fields["Uid"], GID: fields["Gid"], Groups: fields["Groups"], NoNewPrivs: fields["NoNewPrivs"],
		CapEff: fields["CapEff"], CapPrm: fields["CapPrm"],
	}
	if statErr == nil {
		st, ok := statusFile.Sys().(*syscall.Stat_t)
		p.Undumpable = ok && st.Uid == 0 && synthetic.IsRootless(p.UID)
	}
	for line := range strings.Lines(string(limits)) {
		if value, ok := strings.CutPrefix(line, "Max core file size"); ok {
			p.CoreLimit = strings.Join(strings.Fields(value), " ")
		}
	}
	walkErr := filepath.WalkDir(s.config.DataDir, func(path string, _ fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		p.Entries++
		if st, ok := info.Sys().(*syscall.Stat_t); !ok || int(st.Uid) != s.uid || info.Mode().Perm()&harden.Umask != 0 {
			p.Exposed++
		}
		return nil
	})
	return p, errors.Join(err, limitsErr, statErr, walkErr)
}

func (s server) openReplica() *replica.Replica {
	return replica.New(s.config.Replica, s.config.DataDir, logging.New(io.Discard))
}

func (s server) readMemory() (synthetic.Memory, error) {
	fields, err := readStatus(s.pid)
	return synthetic.Memory{RSS: fields["VmRSS"], Peak: fields["VmHWM"]}, err
}

// readVolume reads the /proc/mounts line of the server's data directory and the kernel's release.
func (s server) readVolume() (synthetic.Volume, error) {
	mounts, err := os.ReadFile("/proc/mounts")
	release, releaseErr := os.ReadFile("/proc/sys/kernel/osrelease")
	v := synthetic.Volume{Kernel: strings.TrimSpace(string(release))}
	for line := range strings.Lines(string(mounts)) {
		if fields := strings.Fields(line); len(fields) > 1 && fields[1] == s.config.DataDir {
			v.Mount = strings.TrimSpace(line)
		}
	}
	return v, errors.Join(err, releaseErr)
}

// findServer finds the server, the process running /server whose parent, its monitor, runs /server too, and loads its
// configuration from its environment.
func findServer() (server, error) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return server{}, err
	}
	for _, e := range entries {
		var pid, monitor int
		if _, err := fmt.Sscan(e.Name(), &pid); err != nil || !runsServer(pid) {
			continue
		}
		fields, err := readStatus(pid)
		if _, scanErr := fmt.Sscan(fields["PPid"], &monitor); err != nil || scanErr != nil || !runsServer(monitor) {
			continue
		}
		environ, err := os.ReadFile(fmt.Sprintf("/proc/%d/environ", pid))
		if err != nil {
			return server{}, err
		}
		env := map[string]string{}
		for entry := range strings.SplitSeq(string(environ), "\x00") {
			if k, v, ok := strings.Cut(entry, "="); ok {
				env[k] = v
			}
		}
		c, err := config.Load(func(k string) string { return env[k] })
		if err != nil {
			return server{}, err
		}
		s := server{pid: pid, monitor: monitor, config: c}
		for _, name := range slices.Sorted(maps.Keys(env)) {
			if !slices.Contains(config.ListNames(), name) && !slices.Contains(config.RuntimeTuning, name) &&
				!strings.HasPrefix(name, "FLY_") && name != "PRIMARY_REGION" {
				s.others = append(s.others, name)
			}
		}
		s.uid, s.gid, err = readIDs(pid)
		return s, err
	}
	return server{}, errors.New("no /server process under its monitor: is the server running?")
}

// readIDs reads process pid's real uid and gid from its status.
func readIDs(pid int) (uid, gid int, err error) {
	fields, err := readStatus(pid)
	if err != nil {
		return 0, 0, err
	}
	if _, err := fmt.Sscan(fields["Uid"], &uid); err != nil {
		return 0, 0, fmt.Errorf("/proc/%d/status's Uid: %w", pid, err)
	}
	if _, err := fmt.Sscan(fields["Gid"], &gid); err != nil {
		return 0, 0, fmt.Errorf("/proc/%d/status's Gid: %w", pid, err)
	}
	return uid, gid, nil
}
