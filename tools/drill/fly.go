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
	"time"

	"telephone.computer/server/config"
	"telephone.computer/tools/drill/synthetic"
	"telephone.computer/tools/internal/command"
)

// agentPath is where the agent is uploaded on a drill machine: the image's /tmp, gone with the machine.
const agentPath = "/tmp/drill-agent"

// app is what the drill reads of server/fly.toml: the app, its region, its machine, its environment and where its
// volume is mounted.
type app struct {
	Name   string            `json:"app"`
	Region string            `json:"primary_region"`
	Env    map[string]string `json:"env"`
	VM     []struct {
		Size   string `json:"size"`
		Memory string `json:"memory"`
	} `json:"vm"`
	Mounts []struct {
		Destination string `json:"destination"`
	} `json:"mounts"`
}

// readApp parses the fly.toml at path through flyctl.
func readApp(ctx context.Context, path string) (app, error) {
	out, err := command.Output(ctx, command.Spec{}, "fly", "config", "show", "--local", "--config", path)
	if err != nil {
		return app{}, err
	}
	var a app
	if err := json.Unmarshal(out, &a); err != nil {
		return app{}, err
	}
	if a.Name == "" || a.Region == "" || len(a.VM) != 1 || len(a.Mounts) != 1 || a.Env["REPLICA"] == "" {
		return app{}, fmt.Errorf("%s: want an app, a primary_region, one [[vm]], one [mounts] and REPLICA in [env]", path)
	}
	return a, nil
}

// replica is the REPLICA of a drill named run: the app's bucket, under the run's own prefix.
func (a app) replica(run string) (string, error) {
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
	app      app
	log      io.Writer
	machines []string
	volumes  []string
	booted   bool
}

func (f *fly) run(ctx context.Context, args ...string) ([]byte, error) {
	start := time.Now()
	out, err := command.Output(ctx, command.Spec{}, "fly", append(args, "--app", f.app.Name)...)
	_, _ = fmt.Fprintf(f.log, "  fly %s (%s)\n", strings.Join(args, " "), time.Since(start).Round(time.Second))
	return out, err
}

// volume creates a 1 GB volume in the region, without scheduled snapshots, and returns its id.
func (f *fly) volume(ctx context.Context) (string, error) {
	out, err := f.run(ctx, "volume", "create", "drill", "--region", f.app.Region, "--size", "1",
		"--scheduled-snapshots=false", "--yes", "--json")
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

// machine starts a machine named name from image, with volume mounted and the environment as fly.toml gives the
// server's, but for the drill's replica, sized as fly.toml sizes the server's, and returns its id once it has
// started. ports are extra services, such as the probe's.
func (f *fly) machine(ctx context.Context, image, name, volume, replica string, ports ...string) (string, error) {
	args := []string{
		"machine", "run", image, "--name", name, "--region", f.app.Region, "--vm-size", f.app.VM[0].Size,
		"--vm-memory", strings.TrimSuffix(f.app.VM[0].Memory, "mb"), "--restart", "no",
		"--volume", volume + ":" + f.app.Mounts[0].Destination,
	}
	env := maps.Clone(f.app.Env)
	env["REPLICA"] = replica
	for _, k := range slices.Sorted(maps.Keys(env)) {
		args = append(args, "--env", k+"="+env[k])
	}
	for _, p := range ports {
		args = append(args, "--port", p)
	}
	launched := f.launch(ctx, args)
	id, err := f.find(ctx, name) // a machine that failed to start may still exist, and is removed with the rest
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

// find returns the id of the app's machine named name, or nothing.
func (f *fly) find(ctx context.Context, name string) (string, error) {
	out, err := f.run(ctx, "machine", "list", "--json")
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
		_, err := f.run(ctx, args...)
		if err != nil && strings.Contains(err.Error(), "MANIFEST_UNKNOWN") && time.Since(start) <= registryLag {
			return false, nil
		}
		return true, err
	})
}

// upload puts the agent built at local onto machine.
func (f *fly) upload(ctx context.Context, machine, local string) error {
	_, err := f.run(ctx, "ssh", "sftp", "put", "--machine", machine, "--mode", "0755", "--quiet", local, agentPath)
	return err
}

// agent runs the agent on machine with args and decodes the JSON object it prints last into out.
func (f *fly) agent(ctx context.Context, machine string, out any, args ...string) error {
	stdout, err := f.run(ctx, "ssh", "console", "--machine", machine, "--quiet", "--command",
		agentPath+" "+strings.Join(args, " "))
	if err != nil {
		return err
	}
	lines := bytes.Split(bytes.TrimSpace(stdout), []byte("\n"))
	return json.Unmarshal(lines[len(lines)-1], out)
}

// destroy removes machine and then volume, forgetting each once it is gone.
func (f *fly) destroy(ctx context.Context, machine, volume string) error {
	if _, err := f.run(ctx, "machine", "destroy", machine, "--force"); err != nil {
		return err
	}
	f.machines = remove(f.machines, machine)
	if _, err := f.run(ctx, "volume", "destroy", volume, "--yes"); err != nil {
		return err
	}
	f.volumes = remove(f.volumes, volume)
	return nil
}

// cleanup removes every machine and volume the drill made and has not removed, on its own context, so an
// interrupted drill still cleans up. It returns what it could not remove.
func (f *fly) cleanup() error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	var err error
	for _, m := range f.machines {
		_, mErr := f.run(ctx, "machine", "destroy", m, "--force")
		err = errors.Join(err, mErr)
	}
	for _, v := range f.volumes {
		_, vErr := f.run(ctx, "volume", "destroy", v, "--yes")
		err = errors.Join(err, vErr)
	}
	return err
}

func remove(ids []string, id string) []string {
	return slices.DeleteFunc(ids, func(x string) bool { return x == id })
}
