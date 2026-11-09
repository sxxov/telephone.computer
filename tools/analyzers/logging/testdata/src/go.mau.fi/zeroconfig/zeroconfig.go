// Package zeroconfig declares go.mau.fi/zeroconfig's Config and its Compile, which builds a logger that writes files
// and journald.
package zeroconfig

type Config struct{ MinLevel *string }

func (c *Config) Compile() (any, error) { return nil, nil }
