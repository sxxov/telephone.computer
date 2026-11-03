package main

import (
	"bytes"
	"fmt"
	"os/exec"
	"strings"
)

func git(dir string, args ...string) error {
	_, err := gitOut(dir, args...)
	return err
}

// gitOut runs git in dir and returns its trimmed output, or an error carrying git's own message.
func gitOut(dir string, args ...string) (string, error) {
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("git %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}
	return strings.TrimSpace(string(out)), nil
}
