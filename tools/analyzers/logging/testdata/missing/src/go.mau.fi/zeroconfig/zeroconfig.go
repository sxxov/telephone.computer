// Package zeroconfig is go.mau.fi/zeroconfig as if Config.Compile were renamed.
package zeroconfig

type Config struct{ MinLevel *string }

func (c *Config) Build() (any, error) { return nil, nil }
