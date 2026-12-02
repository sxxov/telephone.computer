package main

import (
	"cmp"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"time"

	"telephone.computer/server/replica"
	"telephone.computer/tools/cmd/drill/synthetic"
)

// wait polls the server's /healthz every second until it answers, if serving, or else until the replica's markers in
// the data directory say every change made before after is in the bucket (replica.ReadStatusThrough).
func wait(ctx context.Context, s server, after string, serving bool) (synthetic.Waited, error) {
	start := time.Now()
	var cutoff time.Time
	if !serving {
		var err error
		if cutoff, err = time.Parse(time.RFC3339Nano, after); err != nil {
			return synthetic.Waited{}, errors.New("wait needs -serving or -after with an RFC 3339 time")
		}
	}
	host, port, err := net.SplitHostPort(s.config.Addr)
	if err != nil {
		return synthetic.Waited{}, err
	}
	url := "http://" + net.JoinHostPort(cmp.Or(host, "localhost"), port) + "/healthz"
	client := &http.Client{Timeout: 10 * time.Second}
	var body string
	err = synthetic.Poll(ctx, time.Second, func() (bool, error) {
		res, err := client.Get(url)
		if err != nil {
			return false, nil // not serving yet: restoring or migrating
		}
		b, err := io.ReadAll(res.Body)
		if err := errors.Join(err, res.Body.Close()); err != nil || res.StatusCode != http.StatusOK {
			return false, err
		}
		body = string(b)
		if serving {
			return true, nil
		}
		through, err := replica.ReadStatusThrough(s.config.DataDir)
		return through.After(cutoff), err
	})
	if err != nil {
		return synthetic.Waited{}, err
	}
	w := synthetic.Waited{Healthz: body, Took: time.Since(start)}
	var memErr, processErr, monitorErr, volErr error
	w.Memory, memErr = s.readMemory()
	w.Process, processErr = s.readProcess()
	w.Monitor, monitorErr = server{pid: s.monitor, config: s.config, uid: s.uid}.readProcess()
	w.Volume, volErr = s.readVolume()
	return w, errors.Join(memErr, processErr, monitorErr, volErr)
}
