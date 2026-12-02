package main

import (
	"errors"
	"io/fs"
	"os"
	"strings"
)

// keyName is the one variable the evals take from the environment or the checkout's .env.
const keyName = "OPENAI_API_KEY"

// readAPIKey returns the key the environment gives, or else the one line of file, a dotenv file such as the checkout's
// .env, that sets it. No other line becomes a variable, and the key is never written anywhere. A missing file gives
// none.
func readAPIKey(fromEnv, file string) (string, error) {
	if fromEnv != "" {
		return fromEnv, nil
	}
	data, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	for line := range strings.Lines(string(data)) {
		value, ok := strings.CutPrefix(strings.TrimPrefix(strings.TrimSpace(line), "export "), keyName+"=")
		if !ok {
			continue
		}
		value = strings.TrimSpace(value)
		if len(value) >= 2 && (value[0] == '"' || value[0] == '\'') && value[len(value)-1] == value[0] {
			value = value[1 : len(value)-1]
		}
		return value, nil
	}
	return "", nil
}
