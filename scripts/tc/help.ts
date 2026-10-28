export const TOP = `tc: the dev CLI (C149). Run it as \`bun tc <command> …\`.

  up <worktree> [--port N] [--platform android|ios|both] [--no-warm]
                   Metro for that worktree on a free port with the e2e flags, bundle warmed; prints export REC_METRO=<port>
  down <worktree|port>
                   stops what \`tc up\` started (pids in a state file; never by pattern; never main's 8086)
  rec <platform> <look> <name> <route> [recorder options]
                   one capture, booking the device; options: --secs --tap --expect --metro … (tc rec --help)
  rec-all <name> <route> [recorder options]
                   the capture on both platforms in both looks
  look <platform> <look> [<name>] <route> [recorder options]
                   a still
  devices [status | book <platform> -- <command>]
                   who holds each device; run a command holding one (one lock per platform)
  gate [--affected | --full [--rebase]] [<worktree>]
                   --affected (default): bun run test:affected; --full: static checks and every messenger test file
  merge <commit> <label> [--rerun-alone]
                   gate the commit after a rebase and fast-forward main (prints MERGED or STOP)
  stack up | status
                   the e2e stack on 8797-8799 (never restarts a running one)
  prune            removes finished capture frames and videos
  backlog          collects the art director's Minor (backlog) sections

Every command takes --help, --dry-run (print what it would do), --verbose (print each command) and --yes.
Without a terminal nothing asks: a missing argument fails with "pass <x>" and its choices, and a command that
changes things (merge, prune) needs --yes.
`;

export const COMMANDS: Record<string, string> = {
  up: `tc up <worktree> [--port N] [--platform android|ios|both] [--no-warm]

Starts Metro for <worktree> (a folder name under the worktrees directory, "main", ".", or a path) on the first free port
from 8095 (or --port), with the e2e flags main's Metro runs with. Waits for it, builds the bundle for each platform so the
first dev-client load is fast (--platform narrows it, --no-warm skips it), records the pid in the state file and prints
  export REC_METRO=<port>
as its last stdout line (progress goes to stderr, so eval "$(bun tc up AX-02)" works). Port 8086 is main's and refused.`,
  down: `tc down <worktree|port>

Stops the Metro \`tc up\` started for that worktree or port (its process group, by recorded pid) and forgets it. Anything
\`tc up\` did not start is refused: tc never kills by pattern, and never stops main's Metro on 8086.`,
  rec: `tc rec <platform> <look> <name> <route-or-url> [recorder options]

platform: android | ios. look: light | dark | light-large | dark-large. Books the platform's device (unless inside
\`tc devices book\`), then runs the recorder; frames land in docs/scratch/agents/rec-out. Recorder options:
  --secs N  --before S  --tap SPEC  --long SPEC  --swipe SPEC  --type TEXT@T  --expect REGEX  --expect-ocr REGEX
  --metro PORT (default $REC_METRO)  --still  --fps N  --out DIR  --stop-driver
Options are passed through unchanged; the recorder's own header lists them in full (scripts/tc/sh/rec.sh).`,
  "rec-all": `tc rec-all <name> <route-or-url> [recorder options]

The same capture on both platforms in both looks (REC_LOOKS, REC_PLATFORMS narrow it), the platforms in parallel, each in
its own device booking. Options as for tc rec. Files: <name>-<platform>-<look>.`,
  look: `tc look <platform> <look> [<name>] <route-or-url> [recorder options]

One still (tc rec … --still). Without <name> it is <platform>-<look>-<route>.`,
  devices: `tc devices [status]
tc devices book <platform> -- <command> [args…]

status shows who holds the android and ios devices. book runs the command holding the platform's one lock and releases it
when the command exits (a dead holder's lock is reclaimed; waits DEVICE_WAIT_S, default 1200, then exits 75). Inside the
command \`tc rec\` does not book again.`,
  gate: `tc gate [--affected | --full [--rebase]] [<worktree>]

--affected (default) runs \`bun run test:affected\` in the worktree (default: this checkout) when it has that script
(AX-01), and otherwise says so and exits 2. --full runs the static checks and every messenger, contracts and snapshot test
file, GATE_JOBS (6) at a time, ending in GATE_OK or GATE_FAIL; --rebase first rebases onto main and installs.`,
  merge: `tc merge <commit> <label> [--rerun-alone]

A temporary worktree part/<label> at <commit>; the full gate after a rebase onto main (one heavy-command slot); a stop
unless the gate's last line is exactly GATE_OK; the trailer rewrite; a fast-forward of main. --rerun-alone reruns a test
file that failed under load by itself. Needs --yes without a terminal.`,
  stack: `tc stack up
tc stack status

up starts scripts/mobile-e2e-stack.ts on 8797-8799 from the main checkout as a background process (pid file and log under
docs/scratch/agents) and waits for its ready line; it refuses when the stack is already running. status says whether the
ports answer and whether tc started it (exit 1 when it is down).`,
  prune: `tc prune

Lists the frames and videos that are done with (see scripts/tc/sh/prune.sh for the ages), then removes them after a yes on
a terminal or with --yes. --dry-run lists only.`,
  backlog: `tc backlog

Collects every art-director verdict's Minor (backlog) section into docs/scratch/design-review/minor-backlog.md.`,
};
