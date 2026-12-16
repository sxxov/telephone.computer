// Package tasks holds the arch tests over mise.toml's tasks: every check is switched on and runs its tool or its
// tests, a heavy job in one of the machine's slots, every check reuses a pass of the inputs it declares, all it reads,
// and starts a heavy job only once the static rules pass, no task loosens a verification, and every app build talks
// to our server over https but a dev task's.
package tasks
