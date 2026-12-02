// Package unix stands in for golang.org/x/sys/unix's environment reads.
package unix

func Getenv(key string) (string, bool) { return "", false }

func Environ() []string { return nil }
