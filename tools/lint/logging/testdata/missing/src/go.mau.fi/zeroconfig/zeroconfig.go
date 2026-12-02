// Package zeroconfig is go.mau.fi/zeroconfig as if Config.Compile and WriterConfig.Compile were renamed.
package zeroconfig

type Config struct{ MinLevel *string }

func (c *Config) Build() (any, error) { return nil, nil }

type WriterConfig struct{ Filename string }

func (wc *WriterConfig) Build() (any, error) { return nil, nil }
