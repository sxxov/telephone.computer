# 0010 · The server starts itself once, as a crash monitor that keeps only frames

**Status.** Proposed 2026-11-04. **Author.** server engineer. **Ticket.** V2-30. **Needs.** the security engineer
(blocking) and the tooling engineer, since it asks for an exemption from the `processes` rule.

## Problem

V2-30 asks that `debug.SetCrashOutput` keep only frames. Today `harden.Output` sends fds 1 and 2 to a pipe whose
reader logs one constant line, so a crash's traceback, which quotes the panic's value, leaks nothing; but it is lost
whole. The runtime freezes every goroutine before it prints a fatal error, so no reader in the same process can reduce
it to frames, and `SetCrashOutput`'s documented use is a second process. Product code starts no process (the
`processes` depguard rule and forbidigo's raw-syscall rule), so a crash on staging shows as a restart and nothing
else.

## Proposal

- `server/cmd/server`, at boot, before `harden.Process`, starts `os.Args[0]` once with one marker argument, as
  `shared/killtest` does: the only process product code starts, by one exempt file.
- The child reads its stdin until EOF, runs `logging`'s frames parser over what it read, and logs one Error line,
  `"crashed"`, with the frames and the panic's type when the first line names one, through the reporting logger, so it
  reaches Sentry; then it exits. It reads no environment but the DSN the parent passes on its stdin's first line.
- The parent calls `debug.SetCrashOutput(pipe, debug.CrashOptions{})`; the child is in the parent's process group, so
  Fly's stop takes both.
- `PR_SET_NO_NEW_PRIVS` stays unset, as now: prctl sets it on one thread, and every thread needs
  `syscall.AllThreadsSyscall`, which forbidigo forbids. It guards exec, which only this child would use.

## Cost

About 80 lines, a test that kills a child with a forced crash (`shared/killtest`), and one exemption line.

## If declined

Crashes stay silent but for the restart; the uptime check and the Fly health check catch an outage, not its cause.
