package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"telephone.computer/server/config"
	"telephone.computer/tools/cmd/drill/synthetic"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/flyctl"
)

// flyAgentPath is where the agent is uploaded on a drill machine: the image's /tmp, gone with the machine.
const flyAgentPath = "/tmp/drill-agent"

// flyApp is what the drill reads of server/fly.toml: the app, its region, its machine, its environment and its volume.
type flyApp struct {
	Name   string            `json:"app"`
	Region string            `json:"primary_region"`
	Env    map[string]string `json:"env"`
	VM     []struct {
		Size   string `json:"size"`
		Memory string `json:"memory"`
	} `json:"vm"`
	Mounts []mount `json:"mounts"`
	// volumeArgs are fly volume create's flags for a volume as Mounts[0] makes one.
	volumeArgs []string
}

// mount is fly.toml's [mounts]: where the volume is mounted, its size, and whether Fly snapshots it.
type mount struct {
	Destination        string `json:"destination"`
	InitialSize        string `json:"initial_size"`
	ScheduledSnapshots *bool  `json:"scheduled_snapshots"`
}

// createArgs are fly volume create's flags for a volume as m makes one: its size, in the GB fly volume create takes as
// a bare number, and its scheduled snapshots, each left to Fly's default where m leaves it.
func (m mount) createArgs() ([]string, error) {
	var args []string
	if m.InitialSize != "" {
		gb, ok := strings.CutSuffix(strings.ToLower(m.InitialSize), "gb")
		if !ok {
			return nil, fmt.Errorf("[mounts] initial_size %q is not in gb, the unit fly volume create takes", m.InitialSize)
		}
		args = append(args, "--size", gb)
	}
	if m.ScheduledSnapshots != nil {
		args = append(args, fmt.Sprintf("--scheduled-snapshots=%t", *m.ScheduledSnapshots))
	}
	return args, nil
}

// readFlyApp parses tree's server/fly.toml (flyctl.Config) through flyctl, which run runs.
func readFlyApp(ctx context.Context, tree string, run command.Runner) (flyApp, error) {
	var out bytes.Buffer
	if err := run(ctx, command.Spec{Dir: tree, Stdout: &out}, "fly", flyctl.BuildShow()...); err != nil {
		return flyApp{}, err
	}
	var a flyApp
	if err := json.Unmarshal(out.Bytes(), &a); err != nil {
		return flyApp{}, err
	}
	if a.Name == "" || a.Region == "" || len(a.VM) != 1 || len(a.Mounts) != 1 || a.Env["REPLICA"] == "" {
		return flyApp{}, fmt.Errorf("%s: want an app, a primary_region, one [[vm]], one [mounts] and REPLICA in [env]",
			flyctl.Config)
	}
	var err error
	a.volumeArgs, err = a.Mounts[0].createArgs()
	return a, err
}

// formatReplica returns the REPLICA of a drill named run: the app's bucket, under the run's own prefix.
func (a flyApp) formatReplica(run string) (string, error) {
	r, err := config.ParseReplica(a.Env["REPLICA"])
	if err != nil || r.Bucket == "" {
		return "", fmt.Errorf("REPLICA in fly.toml is not s3://<bucket>/<prefix>")
	}
	r.Prefix = run
	return r.String(), nil
}

// fly runs flyctl against the app, recording every machine and volume it makes so the drill can remove them, and
// whether a machine has booted, which writes to the drill's prefix.
type fly struct {
	app flyApp
	log io.Writer
	// runner runs each flyctl command: command.Run, or a test's fake.
	runner   command.Runner
	machines []string
	volumes  []string
	booted   bool
}

func (f *fly) runFly(ctx context.Context, args ...string) ([]byte, error) {
	start := time.Now()
	var out bytes.Buffer
	err := f.runner(ctx, command.Spec{Stdout: &out}, "fly", append(args, "--app", f.app.Name)...)
	_, _ = fmt.Fprintf(f.log, "  fly %s (%s)\n", strings.Join(args, " "), time.Since(start).Round(time.Second))
	return out.Bytes(), err
}

// createVolume creates a volume in the region as fly.toml's [mounts] makes the server's, sized and snapshotted alike,
// and returns its id.
func (f *fly) createVolume(ctx context.Context) (string, error) {
	args := append([]string{"volume", "create", "drill", "--region", f.app.Region, "--yes", "--json"}, f.app.volumeArgs...)
	out, err := f.runFly(ctx, args...)
	if err != nil {
		return "", err
	}
	var v struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(out, &v); err != nil || v.ID == "" {
		return "", fmt.Errorf("fly volume create answered %q: %w", out, err)
	}
	f.volumes = append(f.volumes, v.ID)
	return v.ID, nil
}

// createMachine starts a machine named name from image, with volume mounted and the environment as fly.toml gives the
// server's, but for the drill's replica, sized as fly.toml sizes the server's, and returns its id once it has
// started. ports are extra services, such as the probe's.
func (f *fly) createMachine(ctx context.Context, image, name, volume, replica string, ports ...string) (string, error) {
	args := []string{
		"machine", "run", image, "--name", name, "--region", f.app.Region, "--vm-size", f.app.VM[0].Size,
		"--vm-memory", strings.TrimSuffix(f.app.VM[0].Memory, "mb"), "--restart", "no",
		"--volume", volume + ":" + f.app.Mounts[0].Destination,
	}
	env := maps.Clone(f.app.Env)
	env["REPLICA"] = replica
	if env["SENTRY_ENVIRONMENT"] != "" {
		env["SENTRY_ENVIRONMENT"] = formatAlertEnvironment(f.app)
	}
	for _, k := range slices.Sorted(maps.Keys(env)) {
		args = append(args, "--env", k+"="+env[k])
	}
	for _, p := range ports {
		args = append(args, "--port", p)
	}
	launched := f.launch(ctx, args)
	id, err := f.findMachine(ctx, name) // a machine that failed to start may still exist, and is removed with the rest
	if id != "" {
		f.machines = append(f.machines, id)
		f.booted = true
	}
	if err := errors.Join(launched, err); err != nil {
		return "", err
	}
	if id == "" {
		return "", fmt.Errorf("no machine named %s after fly machine run", name)
	}
	return id, nil
}

// findMachine returns the id of the app's machine named name, or nothing.
func (f *fly) findMachine(ctx context.Context, name string) (string, error) {
	out, err := f.runFly(ctx, "machine", "list", "--json")
	if err != nil {
		return "", err
	}
	var machines []struct{ ID, Name string }
	if err := json.Unmarshal(out, &machines); err != nil {
		return "", err
	}
	for _, m := range machines {
		if m.Name == name {
			return m.ID, nil
		}
	}
	return "", nil
}

// registryLag is how long an image the drill has just pushed may take to reach the region's registry: until it has, a
// machine run fails with MANIFEST_UNKNOWN, which launch waits out.
const registryLag = 2 * time.Minute

// launch runs fly machine run with args, again every 10 s while the image has not reached the region's registry.
func (f *fly) launch(ctx context.Context, args []string) error {
	start := time.Now()
	return synthetic.Poll(ctx, 10*time.Second, func() (bool, error) {
		_, err := f.runFly(ctx, args...)
		if err != nil && strings.Contains(err.Error(), "MANIFEST_UNKNOWN") && time.Since(start) <= registryLag {
			return false, nil
		}
		return true, err
	})
}

// upload puts the agent built at local onto machine.
func (f *fly) upload(ctx context.Context, machine, local string) error {
	_, err := f.runFly(ctx, "ssh", "sftp", "put", "--machine", machine, "--mode", "0755", "--quiet", local, flyAgentPath)
	return err
}

// callAgent runs the agent on machine with args and decodes the JSON object it prints last into out.
func (f *fly) callAgent(ctx context.Context, machine string, out any, args ...string) error {
	stdout, err := f.runFly(ctx, "ssh", "console", "--machine", machine, "--quiet", "--command",
		flyAgentPath+" "+strings.Join(args, " "))
	if err != nil {
		return err
	}
	lines := bytes.Split(bytes.TrimSpace(stdout), []byte("\n"))
	return json.Unmarshal(lines[len(lines)-1], out)
}

// readKept returns the lines Fly keeps of machine's log, as fly logs --no-tail prints them, which a machine that has
// stopped still has.
func (f *fly) readKept(ctx context.Context, machine string) (*alertLines, error) {
	out, err := f.runFly(ctx, "logs", "--machine", machine, "--no-tail")
	logs := &alertLines{}
	_, _ = logs.Write(out)
	return logs, err
}

// follow follows machine's log, as fly logs prints it, into logs until stop. stop waits for fly logs to end, so logs
// are whole then, and fails if the machine logged a report Sentry did not take (lines.sent).
func (f *fly) follow(ctx context.Context, machine string) (logs *alertLines, stop func() error) {
	logs = &alertLines{}
	following, cancel := context.WithCancel(ctx)
	var wg sync.WaitGroup
	wg.Go(func() {
		_ = f.runner(following, command.Spec{Stdout: logs}, "fly", "logs", "--app", f.app.Name, "--machine", machine)
	})
	return logs, func() error {
		cancel()
		wg.Wait()
		return logs.checkSent()
	}
}

// destroy removes machine and then volume, forgetting each once it is gone.
func (f *fly) destroy(ctx context.Context, machine, volume string) error {
	if _, err := f.runFly(ctx, "machine", "destroy", machine, "--force"); err != nil {
		return err
	}
	f.machines = removeID(f.machines, machine)
	if _, err := f.runFly(ctx, "volume", "destroy", volume, "--yes"); err != nil {
		return err
	}
	f.volumes = removeID(f.volumes, volume)
	return nil
}

// clean removes every machine and volume the drill made and has not removed, on its own context, so an
// interrupted drill still cleans up. It returns what it could not remove.
func (f *fly) clean() error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	var err error
	for _, m := range f.machines {
		_, mErr := f.runFly(ctx, "machine", "destroy", m, "--force")
		err = errors.Join(err, mErr)
	}
	for _, v := range f.volumes {
		_, vErr := f.runFly(ctx, "volume", "destroy", v, "--yes")
		err = errors.Join(err, vErr)
	}
	return err
}

func removeID(ids []string, id string) []string {
	return slices.DeleteFunc(ids, func(x string) bool { return x == id })
}
