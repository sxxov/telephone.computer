// Package unix declares golang.org/x/sys/unix's Exec, its one call that starts a process (it has no ForkExec).
package unix

func Exec(argv0 string, argv []string, envv []string) error { return nil }
