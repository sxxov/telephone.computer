// Command drill is the restore drill (RFC §7.2 and §7.7, risks R4 and R9): `mise run drill:restore`. In staging-v3,
// on machines and volumes of its own and a bucket prefix of its own, so the serving machine and its copy are never
// touched, it:
//  1. builds the server's image on Fly's builder (pushed, not deployed) and the agent (tools/drill/agent), both from
//     HEAD's commit as committed, the image labelled with the commit;
//  2. boots a server on a new volume, seeds synthetic tenant files and a synthetic deletion log, and waits until the
//     server has copied them all;
//  3. loses that host: destroys its machine and its volume;
//  4. boots a server on another new volume, which restores the copy and re-applies the deletion log before it serves,
//     and times it;
//  5. checks every restored file and that every deleted user stays deleted, in the volume and in the bucket, and that
//     both servers ran as server/harden makes them: no id of root's, no capability, no core file, and nothing in the
//     restored data directory that another user owns or may read;
//  6. measures Fly's proxy limits on that machine: how long a silent request lives, and how large a body passes;
//  7. checks the deployment: the bucket keeps no versions, and no volume of the app has or keeps snapshots; and prints
//     which other variables the server's environment sets;
//  8. logs a panic here as server/api logs one, its type and frames, and checks Sentry takes the report;
//  9. makes each alert fire once on the restored machine (server/alert, and a slow control.db pass), finding its line
//     in the machine's log, then puts the volume back;
//  10. purges its prefix and destroys what it made, also when a phase fails.
//
// Drill machines and the logged panic report to Sentry as fly.toml's SENTRY_ENVIRONMENT with "-drill" after it.
//
// It prints each phase's time and result. -tenants and -deleted default to synthetic.Tenants and synthetic.Deleted.
//
//	drill [-tenants N] [-deleted D] [-probes=false]
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"telephone.computer/tools/drill/synthetic"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/git"
)

// probePort is the port the restored machine's probe server answers on through Fly's proxy, with the same tls and
// http handlers as the app's 443: the serving machine has no service on it, so no other traffic reaches the probe.
const probePort = 8443

func main() {
	tenants := flag.Int("tenants", synthetic.Tenants, "synthetic tenant files")
	deleted := flag.Int("deleted", synthetic.Deleted, "of which belong to deleted users")
	probes := flag.Bool("probes", true, "measure Fly's proxy limits on the restored machine")
	flag.Parse()
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	name := synthetic.Prefix + time.Now().UTC().Format("20060102-150405")
	run := synthetic.Run{Name: name, Tenants: *tenants, Deleted: *deleted}
	err := drill(ctx, run, *probes, os.Stdout)
	if err != nil {
		fmt.Println("drill: FAILED:", err)
		os.Exit(1)
	}
}

// host is a drill machine and its volume.
type host struct{ machine, volume string }

// drill runs every phase, then removes what it made whatever happened.
func drill(ctx context.Context, run synthetic.Run, probes bool, out io.Writer) (err error) {
	a, err := readApp(ctx, filepath.Join("server", "fly.toml"))
	if err != nil {
		return err
	}
	f := &fly{app: a, log: out}
	purged := false
	defer func() {
		if cleanupErr := f.cleanup(); cleanupErr != nil {
			err = errors.Join(err, fmt.Errorf("cleaning up: %w", cleanupErr))
		}
		if f.booted && !purged {
			_, _ = fmt.Fprintf(out, "drill: the bucket's prefix %s was not purged: boot a drill machine on it and run the agent's purge\n", run.Name)
		}
	}()
	replica, err := a.replica(run.Name)
	if err != nil {
		return err
	}
	_, _ = fmt.Fprintf(out, "drill %s: %d tenant files, %d deleted users, replica %s\n", run.Name, run.Tenants, run.Deleted, replica)
	dir, err := os.MkdirTemp("", "drill-agent-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(dir)) }()
	image, agent, err := build(ctx, ".", f.app.Name, dir, out, command.Run)
	if err != nil {
		return err
	}
	lost, lostProcess, err := seed(ctx, f, run, image, replica, agent, out)
	if err != nil {
		return err
	}
	start := time.Now()
	if err := f.destroy(ctx, lost.machine, lost.volume); err != nil {
		return err
	}
	_, _ = fmt.Fprintf(out, "lost the host: machine and volume destroyed in %s\n", time.Since(start).Round(time.Second))
	restored, restoredProcess, err := restore(ctx, f, run, image, replica, agent, out)
	if err != nil {
		return err
	}
	if probes {
		measure(ctx, f, restored.machine, out)
	}
	// A server not hardened, a deployment that keeps old copies, a report Sentry did not take or an alert that did not
	// fire fails the drill, once the rest has run and the prefix is purged.
	checked := errors.Join(hardened(lostProcess, restoredProcess), deployment(ctx, f, restored.machine, out),
		report(ctx, f.app, out), alerts(ctx, f, restored.machine, out))
	var p synthetic.Purged
	if err := f.agent(ctx, restored.machine, &p, "purge"); err != nil {
		return errors.Join(checked, err)
	}
	purged = p.Left == 0
	_, _ = fmt.Fprintf(out, "purged %d copies under %s, leaving %d\n", p.Copies, p.Prefix, p.Left)
	return errors.Join(checked, f.destroy(ctx, restored.machine, restored.volume))
}

// build builds what the drill rehearses from HEAD's commit in repo, as committed (git.Commit.Export), and never from
// the work tree's edits: it pushes the server's image to app's registry, labelled with the commit, and builds the
// agent for a Fly machine into dir. HEAD, not main, since a drill rehearses a branch before it merges.
func build(ctx context.Context, repo, app, dir string, out io.Writer, run command.Runner) (image, agent string,
	err error) {
	start := time.Now()
	head, err := git.Resolve(repo, "HEAD")
	if err != nil {
		return "", "", err
	}
	agent = filepath.Join(dir, "drill-agent")
	err = head.Export(repo, func(tree string) error {
		if err := run(ctx, command.Spec{Dir: tree, Stdout: io.Discard}, "fly", "deploy", "--config",
			filepath.Join("server", "fly.toml"), "--build-only", "--push", "--remote-only", "--image-label", head.Label(),
		); err != nil {
			return err
		}
		return run(ctx, command.Spec{Dir: tree, Env: []string{"GOOS=linux", "GOARCH=amd64", "CGO_ENABLED=0"}},
			"go", "build", "-trimpath", "-ldflags=-s -w", "-o", agent, "./tools/drill/agent")
	})
	if err != nil {
		return "", "", err
	}
	image = "registry.fly.io/" + app + ":" + head.Label()
	_, _ = fmt.Fprintf(out, "built %s and the agent from HEAD at %s, %s, in %s\n", image, head.Label(), head.Subject,
		time.Since(start).Round(time.Second))
	return image, agent, nil
}
