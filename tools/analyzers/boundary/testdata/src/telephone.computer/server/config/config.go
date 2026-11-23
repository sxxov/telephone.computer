// Package config is the server's environment boundary: it reads its variables once, at boot, and decodes them.
package config

import (
	"encoding/json"
	"os"
)

type Config struct{ Addr string }

// Load reads the environment and decodes what it read into a type of ours: both are the boundary's to do.
func Load(getenv func(string) string) (Config, error) {
	var config Config
	err := json.Unmarshal([]byte(getenv("CONFIG")), &config)
	if addr, ok := os.LookupEnv("ADDR"); ok {
		config.Addr = addr
	}
	return config, err
}
