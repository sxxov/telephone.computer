// Package config reads the server's configuration from the environment, once, at boot (RFC §7.10). On Fly the
// variables are fly.toml's [env] and the app's secrets. Every variable is a row of vars, which both Load and
// Example read, so .env.example (gen/.env.example, which mise run gen writes) lists exactly what Load reads. Every
// variable is required, or required when another's value needs it: Load names each one that is missing, so a bad
// deploy fails at its first boot instead of at its first request. Nothing else in the server's code reads the
// environment. The AWS SDK reads a few settings of its own: a proxy (HTTPS_PROXY, NO_PROXY), a retry mode
// (AWS_NEW_RETRIES_2026), and what its user agent and tracing report (AWS_EXECUTION_ENV, Lambda's variables).
package config

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"path/filepath"
	"strings"
)

// Config is the server's configuration.
type Config struct {
	// DataDir holds control.db, tenants/ and the volume marker: the data volume's mount point.
	DataDir string
	// Addr is the address the server listens on.
	Addr string
	// Replica is where the data directory's copy lives (RFC §7.2).
	Replica Replica
}

// Replica is where server/replica keeps the data directory's copy: a bucket, or a directory on this machine.
type Replica struct {
	// Bucket and Prefix name the copy in object storage (s3://<bucket>/<prefix>); Bucket is empty for a directory. The
	// prefix is never empty, so the copy's keys are all under it.
	Bucket, Prefix string
	// Dir is the copy's directory (file://<dir>), outside the data directory; empty for a bucket.
	Dir string
	// Endpoint, Region, AccessKeyID and SecretAccessKey reach the bucket: the secrets `fly storage create` sets.
	// SecretAccessKey is a secret: nothing prints it.
	Endpoint, Region, AccessKeyID, SecretAccessKey string
}

// variable is one environment variable: its name, what it is for, the value .env.example shows, and how Load stores
// it. set fails a value that does not parse; Load reports the variable's name alone, never set's error, since a parse
// error (net's, strconv's) quotes the value. needed, unless nil, says when the variable is required, from the
// variables before it; a nil needed is always required.
type variable struct {
	name, doc, example string
	set                func(*Config, string) error
	needed             func(Config) bool
}

// inBucket requires the bucket's credentials when the replica is in a bucket.
func inBucket(c Config) bool { return c.Replica.Bucket != "" }

var vars = []variable{
	{
		name: "DATA_DIR", example: "/data",
		doc: "The data volume's mount point, which must already exist: it holds control.db, tenants/ and the volume " +
			"marker, and the server never creates it, so a machine booted without its volume fails.",
		set: func(c *Config, v string) error {
			c.DataDir = v
			return nil
		},
	},
	{
		name: "ADDR", example: ":8080",
		doc: "The address to listen on, host:port. On Fly the port is fly.toml's internal_port.",
		set: func(c *Config, v string) error {
			c.Addr = v
			_, _, err := net.SplitHostPort(v)
			return err
		},
	},
	{
		name: "REPLICA", example: "s3://telephone-computer-staging-v3-backups/data",
		doc: "Where the data directory's copy lives, which a boot on an empty volume restores: s3://<bucket>/<prefix> " +
			"on Fly, with the AWS_ variables below, or file://<absolute directory> on this Mac (mise run dev:server).",
		set: func(c *Config, v string) error {
			r, err := ParseReplica(v)
			c.Replica.Bucket, c.Replica.Prefix, c.Replica.Dir = r.Bucket, r.Prefix, r.Dir
			return err
		},
	},
	{
		name: "AWS_ENDPOINT_URL_S3", example: "https://fly.storage.tigris.dev", needed: inBucket,
		doc: "The bucket's S3 endpoint, when REPLICA is s3://. On Fly, a secret `fly storage create` sets.",
		set: func(c *Config, v string) error {
			c.Replica.Endpoint = v
			u, err := url.Parse(v)
			if err == nil && (u.Scheme != "https" || u.Host == "") {
				err = errors.New("not an https URL")
			}
			return err
		},
	},
	{
		name: "AWS_REGION", example: "auto", needed: inBucket,
		doc: "The bucket's region, when REPLICA is s3://. On Fly, a secret `fly storage create` sets.",
		set: func(c *Config, v string) error {
			c.Replica.Region = v
			return nil
		},
	},
	{
		name: "AWS_ACCESS_KEY_ID", example: "tid_example", needed: inBucket,
		doc: "The bucket's access key id, when REPLICA is s3://. On Fly, a secret `fly storage create` sets.",
		set: func(c *Config, v string) error {
			c.Replica.AccessKeyID = v
			return nil
		},
	},
	{
		name: "AWS_SECRET_ACCESS_KEY", example: "tsec_example", needed: inBucket,
		doc: "The bucket's secret key, when REPLICA is s3://. On Fly, a secret `fly storage create` sets.",
		set: func(c *Config, v string) error {
			c.Replica.SecretAccessKey = v
			return nil
		},
	},
}

// ParseReplica parses a REPLICA value, the replica's location: s3://<bucket>/<prefix>, whose prefix may not be empty,
// or file://<absolute directory>. The bucket's credentials are other variables.
func ParseReplica(v string) (Replica, error) {
	u, err := url.Parse(v)
	if err != nil {
		return Replica{}, err
	}
	switch prefix := strings.Trim(u.Path, "/"); {
	case u.Scheme == "s3" && u.Host != "" && prefix != "" && u.RawQuery == "":
		return Replica{Bucket: u.Host, Prefix: prefix}, nil
	case u.Scheme == "file" && u.Host == "" && filepath.IsAbs(u.Path) && u.RawQuery == "":
		return Replica{Dir: filepath.Clean(u.Path)}, nil
	}
	return Replica{}, errors.New("neither s3://<bucket>/<prefix> nor file://<absolute directory>")
}

// String is r's location as REPLICA gives it, which ParseReplica reads back. It holds no credential, so printing a
// Replica never prints its secret key.
func (r Replica) String() string {
	if r.Bucket == "" {
		return (&url.URL{Scheme: "file", Path: r.Dir}).String()
	}
	return (&url.URL{Scheme: "s3", Host: r.Bucket, Path: "/" + r.Prefix}).String()
}

// Load reads every variable through getenv, which is os.Getenv outside tests. It returns an error naming each
// variable that is unset though required or does not parse, never a value, since some are secrets.
func Load(getenv func(string) string) (Config, error) {
	var c Config
	var problems []error
	for _, v := range vars {
		value := getenv(v.name)
		if value == "" {
			if v.needed == nil || v.needed(c) {
				problems = append(problems, fmt.Errorf("%s is not set", v.name))
			}
			continue
		}
		if v.set(&c, value) != nil {
			problems = append(problems, fmt.Errorf("%s does not parse", v.name))
		}
	}
	if len(problems) > 0 {
		return Config{}, fmt.Errorf("configuration: %w", errors.Join(problems...))
	}
	return c, nil
}

// Example is .env.example: each variable with what it is for and an example value.
func Example() string {
	var b strings.Builder
	b.WriteString("# The server's environment, generated from server/config by mise run gen.\n")
	b.WriteString("# Every variable is required, unless its comment says when.\n")
	for _, v := range vars {
		fmt.Fprintf(&b, "\n# %s\n%s=%s\n", v.doc, v.name, v.example)
	}
	return b.String()
}
