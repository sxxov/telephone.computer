// Command drill is the restore drill (RFC §7.2 and §7.7, risks R4 and R9): `mise run drill:restore`. In staging-v3,
// on machines and volumes of its own and a bucket prefix of its own, so the serving machine and its copy are never
// touched, it:
//  1. reads the app from server/fly.toml and builds the server's image on Fly's builder (pushed, not deployed) and the
//     agent (tools/cmd/drill/agent), all from HEAD's commit as committed, the image tagged drill-<the commit's label>;
//  2. boots a server on a new volume, seeds synthetic tenant files and a synthetic deletion log, and waits until the
//     server has copied them all;
//  3. loses that host: destroys its machine and its volume;
//  4. boots a server on another new volume, which restores the copy and re-applies the deletion log before it serves,
//     and times it;
//  5. checks every restored file and that every deleted user stays deleted, in the volume and in the bucket, and that
//     both servers and their monitors ran as server/harden makes them: no id of root's, no capability, no core file,
//     and nothing in the restored data directory that another user owns or may read;
//  6. measures Fly's proxy limits on that machine: how long a silent request lives, and how large a body passes;
//  7. checks the deployment: the bucket keeps no versions, and no volume of the app has or keeps snapshots; and prints
//     which other variables the server's environment sets;
//  8. logs a panic here as server/api logs one, its type and frames, and checks Sentry takes the report;
//  9. makes each alert fire once on the restored machine (server/alert, and a slow control.db pass), finding its line
//     in the machine's log, then puts the volume back;
//  10. crashes the restored machine's server for real, with SIGQUIT from the agent, and checks that its monitor logs
//     one crashed line of frames, which Sentry takes, and ends with the crash's code; then starts the machine again;
//  11. purges its prefix and destroys what it made, also when a phase fails.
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

	"telephone.computer/tools/cmd/drill/synthetic"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/flyctl"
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
	err := runDrill(ctx, run, *probes, os.Stdout)
	if err != nil {
		fmt.Println("drill: FAILED:", err)
		os.Exit(1)
	}
}

// host is a drill machine and its volume.
type host struct{ machine, volume string }

// runDrill runs every phase, then removes what it made whatever happened.
func runDrill(ctx context.Context, run synthetic.Run, probes bool, out io.Writer) (err error) {
	dir, err := os.MkdirTemp("", "drill-agent-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(dir)) }()
	r, err := prepareDrill(ctx, ".", run, dir, out, command.Run)
	if err != nil {
		return err
	}
	image, replica, agent := r.image, r.replica, r.agent // from one commit (prepare)
	f := &fly{app: r.app, log: out, runner: command.Run}
	purged := false
	defer func() {
		if cleanupErr := f.clean(); cleanupErr != nil {
			err = errors.Join(err, fmt.Errorf("cleaning up: %w", cleanupErr))
		}
		if f.booted && !purged {
			_, _ = fmt.Fprintf(out, "drill: the bucket's prefix %s was not purged: boot a drill machine on it and run the agent's purge\n", run.Name)
		}
	}()
	lost, lostRun, err := seedPhase(ctx, f, run, image, replica, agent, out)
	if err != nil {
		return err
	}
	start := time.Now()
	if err := f.destroy(ctx, lost.machine, lost.volume); err != nil {
		return err
	}
	_, _ = fmt.Fprintf(out, "lost the host: machine and volume destroyed in %s\n", time.Since(start).Round(time.Second))
	restored, restoredRun, err := restorePhase(ctx, f, run, image, replica, agent, out)
	if err != nil {
		return err
	}
	if probes {
		measurePhase(ctx, f, restored.machine, out)
	}
	// A server not hardened, a deployment that keeps old copies, a report Sentry did not take, an alert that did not
	// fire or a crash its monitor did not report fails the drill, once the rest has run and the prefix is purged.
	checked := errors.Join(checkPhaseHardened(lostRun, restoredRun), alertDeployment(ctx, f, restored.machine, out),
		reportAlert(ctx, f.app, out), checkAlerts(ctx, f, restored.machine, out), crash(ctx, f, restored.machine, agent, out))
	var p synthetic.Purged
	if err := f.callAgent(ctx, restored.machine, &p, "purge"); err != nil {
		return errors.Join(checked, err)
	}
	purged = p.Left == 0
	_, _ = fmt.Fprintf(out, "purged %d copies under %s, leaving %d\n", p.Copies, p.Prefix, p.Left)
	return errors.Join(checked, f.destroy(ctx, restored.machine, restored.volume))
}

// rehearsal is what a drill rehearses, all from one commit: the app as its server/fly.toml says, the run's replica in
// the app's bucket, the server's image and the agent.
type rehearsal struct {
	app                   flyApp
	replica, image, agent string
}

// prepareDrill resolves HEAD in repo once and, in one export of its commit as committed (git.Commit.Export), reads the
// app, names the run's replica, and builds the image and the agent into dir: a drill rehearses that commit throughout,
// and never the work tree's edits. HEAD, not main, since a drill rehearses a branch before it merges.
func prepareDrill(ctx context.Context, repo string, run synthetic.Run, dir string, out io.Writer,
	runner command.Runner) (r rehearsal, err error) {
	head, err := git.ResolveCommit(repo, "HEAD")
	if err != nil {
		return rehearsal{}, err
	}
	err = head.Export(repo, func(tree string) error {
		var err error
		if r.app, err = readFlyApp(ctx, tree, runner); err != nil {
			return err
		}
		if r.replica, err = r.app.formatReplica(run.Name); err != nil {
			return err
		}
		_, _ = fmt.Fprintf(out, "drill %s of HEAD at %s, %s: %d tenant files, %d deleted users, replica %s\n",
			run.Name, head.FormatLabel(), head.Subject, run.Tenants, run.Deleted, r.replica)
		r.image, r.agent, err = buildImageAndAgent(ctx, tree, head, r.app.Name, dir, out, runner)
		return err
	})
	if err != nil {
		return rehearsal{}, err
	}
	return r, nil
}

// buildImageAndAgent pushes the server's image, built from tree, head's export, to app's registry as a rehearsal
// (flyctl.BuildRehearsal), whose tag is never a release's, and builds the agent for a Fly machine from tree into dir,
// with mise's GOFLAGS, as everything mise builds is built: -trimpath among them.
func buildImageAndAgent(ctx context.Context, tree string, head git.Commit, app, dir string, out io.Writer,
	run command.Runner) (image, agent string, err error) {
	start := time.Now()
	if err := run(ctx, command.Spec{Dir: tree, Stdout: io.Discard}, "fly", flyctl.BuildRehearsal(head)...); err != nil {
		return "", "", err
	}
	agent = filepath.Join(dir, "drill-agent")
	if err := run(ctx, command.Spec{Dir: tree, Env: []string{"GOOS=linux", "GOARCH=amd64", "CGO_ENABLED=0"}},
		"go", "build", "-ldflags=-s -w", "-o", agent, "./tools/cmd/drill/agent"); err != nil {
		return "", "", err
	}
	image = flyctl.FormatImage(app, flyctl.FormatDrillTag(head))
	_, _ = fmt.Fprintf(out, "built %s and the agent in %s\n", image, time.Since(start).Round(time.Second))
	return image, agent, nil
}
