package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"telephone.computer/tools/cmd/drill/synthetic"
	"telephone.computer/tools/internal/command"
)

// boot makes a volume and a machine on it named name, and uploads the agent.
func boot(ctx context.Context, f *fly, image, name, replica, agent string, ports ...string) (host, error) {
	volume, err := f.createVolume(ctx)
	if err != nil {
		return host{}, err
	}
	machine, err := f.createMachine(ctx, image, name, volume, replica, ports...)
	if err != nil {
		return host{}, err
	}
	return host{machine, volume}, f.upload(ctx, machine, agent)
}

// seedPhase boots the host to be lost, seeds the run on it, and waits until its server has copied everything. It
// returns how that server and its monitor run, as the agent printed it.
func seedPhase(ctx context.Context, f *fly, run synthetic.Run, image, replica, agent string, out io.Writer) (host,
	synthetic.Waited, error,
) {
	h, err := boot(ctx, f, image, run.Name+"-lost", replica, agent)
	if err != nil {
		return h, synthetic.Waited{}, err
	}
	var s synthetic.Seeded
	if err := f.callAgent(ctx, h.machine, &s, "seed", "-run", run.Name, "-tenants", strconv.Itoa(run.Tenants),
		"-deleted", strconv.Itoa(run.Deleted)); err != nil {
		return h, synthetic.Waited{}, err
	}
	seeded := time.Now().UTC()
	_, _ = fmt.Fprintf(out, "seeded %d tenant files (%d MiB of rows) and %d deletions in %s\n", s.Tenants, s.Bytes>>20,
		s.Deleted, s.Took.Round(time.Second))
	var w synthetic.Waited
	if err := f.callAgent(ctx, h.machine, &w, "wait", "-after", seeded.Format(time.RFC3339Nano)); err != nil {
		return h, synthetic.Waited{}, err
	}
	_, _ = fmt.Fprintf(out, "replicated every change in %s; server memory %s, peak %s; kernel %s, volume %s; process %s; monitor %s:\n%s",
		w.Took.Round(time.Second), w.Memory.RSS, w.Memory.Peak, w.Volume.Kernel, w.Volume.Mount, w.Process, w.Monitor,
		indent(w.Healthz))
	return h, w, nil
}

// restorePhase boots a new host on the lost one's replica, with the probe's port, and times it until it serves, then
// verifies it. It returns how that server and its monitor run, as the agent printed it.
func restorePhase(ctx context.Context, f *fly, run synthetic.Run, image, replica, agent string, out io.Writer) (host,
	synthetic.Waited, error,
) {
	start := time.Now()
	h, err := boot(ctx, f, image, run.Name+"-restored", replica, agent,
		fmt.Sprintf("%d:%s/tcp:tls:http", probePort, strings.TrimPrefix(synthetic.ProbeAddr, ":")))
	if err != nil {
		return h, synthetic.Waited{}, err
	}
	var w synthetic.Waited
	if err := f.callAgent(ctx, h.machine, &w, "wait", "-serving"); err != nil {
		return h, synthetic.Waited{}, err
	}
	_, _ = fmt.Fprintf(out, "restored: serving %s after the new volume was asked for; server memory %s, peak %s; process %s; monitor %s:\n%s",
		time.Since(start).Round(time.Second), w.Memory.RSS, w.Memory.Peak, w.Process, w.Monitor, indent(w.Healthz))
	var v synthetic.VerifyAnswer
	if err := f.callAgent(ctx, h.machine, &v, "verify", "-run", run.Name, "-tenants", strconv.Itoa(run.Tenants),
		"-deleted", strconv.Itoa(run.Deleted)); err != nil {
		return h, w, err
	}
	_, _ = fmt.Fprintf(out, "verified: %d tenant files hold exactly their rows, %d deleted users have no file and no copy, %d problems\n",
		v.Kept, v.Erased, v.Problems)
	if v.Problems > 0 || v.Kept != run.Tenants-run.Deleted || v.Erased != run.Deleted {
		return h, w, fmt.Errorf("the restore is wrong:\n%s", strings.Join(v.Shown, "\n"))
	}
	return h, w, nil
}

// checkPhaseHardened checks how both hosts' servers and their monitors ran: as server/harden makes a server run, and,
// on the restored host, whose data directory the server restored, with no entry another user owns or may read.
func checkPhaseHardened(lost, restored synthetic.Waited) error {
	err := errors.Join(lost.Process.CheckHardened(), lost.Monitor.CheckHardened(), restored.Process.CheckHardened(),
		restored.Monitor.CheckHardened(), restored.Process.CheckUnexposed())
	if err != nil {
		return fmt.Errorf("a server or its monitor is not hardened: %w", err)
	}
	return nil
}

// probeStart is how long measure waits for the probe server to answer over Fly's proxy before probing anyway.
const probeStart = time.Minute

// measurePhase runs the agent's probe server on machine and probes it through Fly's proxy, printing what each side saw.
func measurePhase(ctx context.Context, f *fly, machine string, out io.Writer) {
	probing, stop := context.WithCancel(ctx)
	var server bytes.Buffer
	var wg sync.WaitGroup
	wg.Go(func() {
		_ = f.runner(probing, command.Spec{Stdout: &server}, "fly", "ssh", "console", "--app", f.app.Name,
			"--machine", machine, "--quiet", "--command", flyAgentPath+" probe -addr "+synthetic.ProbeAddr)
	})
	host := f.app.Name + ".fly.dev"
	client := buildProbeClient()
	// The probe server starts over ssh: a route it has not got answers 404 once it listens.
	starting, started := context.WithTimeout(ctx, probeStart)
	err := synthetic.Poll(starting, 2*time.Second, func() (bool, error) {
		return sendProbe(starting, client, "ready", fmt.Sprintf("https://%s:%d/", host, probePort), 0).Status == http.StatusNotFound, nil
	})
	started()
	if err != nil {
		_, _ = fmt.Fprintf(out, "the probe server did not answer within %s (%v); probing anyway\n", probeStart, err)
	}
	start := time.Now()
	results := probeProxy(ctx, host, probePort)
	took := time.Since(start)
	time.Sleep(5 * time.Second) // the probe server's last lines cross ssh after its last answer
	stop()
	wg.Wait()
	_, _ = fmt.Fprintf(out, "proxy probes through %s:%d (%s), as this Mac saw them:\n", host, probePort,
		took.Round(time.Second))
	for _, r := range results {
		_, _ = fmt.Fprintf(out, "  %s\n", r)
	}
	_, _ = fmt.Fprintf(out, "and as the machine saw them:\n%s", indent(server.String()))
}

func indent(s string) string {
	var b strings.Builder
	for line := range strings.Lines(s) {
		b.WriteString("  " + line)
	}
	return b.String()
}
