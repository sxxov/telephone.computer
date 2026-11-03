// Command agent is the restore drill's hands on a Fly machine (tools/drill uploads it and runs it over fly ssh). It
// reads the configuration of the server running beside it from /proc, so it acts on exactly that server's data
// directory and replica, and prints one JSON object per command:
//
//	agent seed -run R -tenants N -deleted D   write the run's synthetic tenant files and deletion log
//	agent wait -after T                       wait until the server has copied every change made before T
//	agent wait -serving                       wait until the server serves, after any restore
//	agent verify -run R -tenants N -deleted D check the restored data directory and bucket against the run
//	agent purge                               delete every copy under the drill's prefix, and nothing else
//	agent probe -addr :8081                   serve the proxy probes until killed
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sync/errgroup"

	"telephone.computer/server/config"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/tools/drill/synthetic"
)

// PurgePrefix starts every prefix purge may empty: a drill's own, never the server's.
const PurgePrefix = "drill-"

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
	flags.IntVar(&run.Tenants, "tenants", 5000, "synthetic tenant files")
	flags.IntVar(&run.Deleted, "deleted", 50, "of which belong to deleted users")
	after := flags.String("after", "", "wait: until every change before this time (RFC 3339) is copied")
	serving := flags.Bool("serving", false, "wait: until the server serves")
	addr := flags.String("addr", ":8081", "probe: the address to listen on")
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
	switch command {
	case "seed":
		return run.Seed(ctx, server.config.DataDir, workers)
	case "wait":
		return wait(ctx, server, *after, *serving)
	case "verify":
		return verify(ctx, server, run)
	case "purge":
		return purge(ctx, server)
	}
	return nil, fmt.Errorf("no command %q", command)
}

// Verified is verify's answer: the run's check and the server's memory.
type Verified struct {
	synthetic.Verified
	Memory Memory
}

func verify(ctx context.Context, s server, run synthetic.Run) (Verified, error) {
	keys, err := s.replica().Keys(ctx)
	if err != nil {
		return Verified{}, err
	}
	v, err := run.Verify(ctx, s.config.DataDir, keys, workers)
	if err != nil {
		return Verified{}, err
	}
	m, err := s.memory()
	return Verified{Verified: v, Memory: m}, err
}

// Purged is purge's answer: the prefix, how many copies it removed, and how many the bucket lists under it after.
type Purged struct {
	Prefix       string
	Copies, Left int
}

// removers is how many copies purge removes at once.
const removers = 16

// purge removes every key under the server's prefix, which must be a drill's, then lists the prefix again.
func purge(ctx context.Context, s server) (Purged, error) {
	prefix := s.config.Replica.Prefix
	if s.config.Replica.Bucket == "" || !strings.HasPrefix(prefix, PurgePrefix) {
		return Purged{}, fmt.Errorf("refusing to purge %q: only a prefix starting %q is a drill's", prefix, PurgePrefix)
	}
	copies := s.replica()
	keys, err := copies.Keys(ctx)
	if err != nil {
		return Purged{}, err
	}
	var g errgroup.Group
	g.SetLimit(removers)
	for _, key := range keys {
		g.Go(func() error { return copies.Remove(ctx, key) })
	}
	err = g.Wait()
	left, listErr := copies.Keys(ctx)
	return Purged{Prefix: prefix, Copies: len(keys), Left: len(left)}, errors.Join(err, listErr)
}

// server is the server process beside the agent.
type server struct {
	pid    int
	config config.Config
}

func (s server) replica() *replica.Replica {
	return replica.New(s.config.Replica, s.config.DataDir, logging.New(io.Discard))
}

// Memory is the server's resident memory now and at its peak, from /proc/<pid>/status.
type Memory struct {
	RSS, Peak string
}

func (s server) memory() (Memory, error) {
	status, err := os.ReadFile(fmt.Sprintf("/proc/%d/status", s.pid))
	var m Memory
	for line := range strings.Lines(string(status)) {
		if value, ok := strings.CutPrefix(line, "VmRSS:"); ok {
			m.RSS = strings.TrimSpace(value)
		} else if value, ok := strings.CutPrefix(line, "VmHWM:"); ok {
			m.Peak = strings.TrimSpace(value)
		}
	}
	return m, err
}

// findServer finds the process running /server and loads its configuration from its environment.
func findServer() (server, error) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return server{}, err
	}
	for _, e := range entries {
		var pid int
		if _, err := fmt.Sscan(e.Name(), &pid); err != nil {
			continue
		}
		if exe, err := os.Readlink(fmt.Sprintf("/proc/%d/exe", pid)); err != nil || exe != "/server" {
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
		return server{pid: pid, config: c}, err
	}
	return server{}, errors.New("no /server process: is the server running?")
}

// poll calls done every interval until it reports true, fails, or ctx ends.
func poll(ctx context.Context, interval time.Duration, done func() (bool, error)) error {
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
