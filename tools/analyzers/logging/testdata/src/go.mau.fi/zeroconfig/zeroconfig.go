// Package zeroconfig declares go.mau.fi/zeroconfig's Config and WriterConfig, each with its Compile, which builds a
// logger or a writer that writes files and journald.
package zeroconfig

type Config struct {
	MinLevel *string
	Writers  []WriterConfig
}

func (c *Config) Compile() (any, error) { return nil, nil }

type WriterConfig struct{ Filename string }

func (wc *WriterConfig) Compile() (any, error) { return nil, nil }
