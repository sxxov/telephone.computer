// Package config reads the server's configuration from the environment, once, at boot (RFC §7.10). On Fly the
// variables are fly.toml's [env] and the app's secrets. Every variable is a row of vars, which both Load and
// Example read, so .env.example (gen/.env.example, which mise run gen writes) lists exactly what Load reads. Every
// variable is required: Load names each one that is missing, so a bad deploy fails at its first boot instead of at
// its first request. Nothing else in the server reads the environment.
package config

import (
	"errors"
	"fmt"
	"net"
	"strings"
)

// Config is the server's configuration.
type Config struct {
	// DataDir holds control.db, tenants/ and the volume marker: the data volume's mount point.
	DataDir string
	// Addr is the address the server listens on.
	Addr string
}

// variable is one environment variable: its name, what it is for, the value .env.example shows, and how Load stores
// it. set fails a value that does not parse; Load reports the variable's name alone, never set's error, since a parse
// error (net's, strconv's) quotes the value.
type variable struct {
	name, doc, example string
	set                func(*Config, string) error
}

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
}

// Load reads every variable through getenv, which is os.Getenv outside tests. It returns an error naming each
// variable that is unset or does not parse, never a value, since some are secrets.
func Load(getenv func(string) string) (Config, error) {
	var c Config
	var problems []error
	for _, v := range vars {
		value := getenv(v.name)
		if value == "" {
			problems = append(problems, fmt.Errorf("%s is not set", v.name))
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
	b.WriteString("# Every variable is required.\n")
	for _, v := range vars {
		fmt.Fprintf(&b, "\n# %s\n%s=%s\n", v.doc, v.name, v.example)
	}
	return b.String()
}
