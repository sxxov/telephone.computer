# Build to demonstrated outcomes

Accepted by the owner on 2026-12-13: "pause implementation from the orchestrator, take over as custodian & implement
all your changes", then "document this & ensure agents follow it ... keeping in mind the original 5:1:1 ratio & usage
limit time quotas". This changes how work is assigned, launched, reviewed and paced. It does not change the locked
RFC, product decisions, source parity, commit order or checks. The legacy dispatcher stays paused by its local STOP
file; its leases, hand-offs, verdicts and branches are kept. A suspended gate is not evidence of a product failure.

## The case

Measured on main at `c418c52d1` from the plan, the dispatcher's events and 24 Codex worktree sessions (20 tickets,
2026-12-09 to 12):

- **Done tickets did not add up to a usable app.** The conversation screen's ticket was done while the route to it
  still drew `EmptyView()`; wiring the route, tapping a row and testing the journey were three more tickets. G4's
  graph held 91 tickets: 48 done, 43 open, 9 blocked and **1** ready. The dispatcher filled its slots from elsewhere,
  so four builders could run all day without moving the walkthrough.
- **The cost was rediscovery, hand-offs and waiting, not code.** 1,717 model calls (median 75 a session), 199.6M
  gross input (196.2M of it cached, 3.36M uncached) and 0.48M output. A session's first input was about 32k tokens
  before it read any code. The one-file route change spent 90 calls, 35 of them waiting, and ended blocked on whether
  a Simulator gesture or the app had failed.
- **The process multiplied sessions.** Over four days: 60 builder launches, 31 feature-owner returns, 33 triage
  starts (19 for one item), 36 reviews, 38 re-checks and 37 merges. Of 33 blocking reviews, 10 blocked on structure
  or taste alone, each costing a fix turn, a check and a re-check. Tickets were launched to discover they could not
  start: one device-journey ticket spent about 84k uncached tokens learning its prerequisites did not exist.
- **Tests were strong below the app and absent at it.** The Go and server behaviour tests (upload races, sends
  through a fake phone, privacy boundaries) catch what they should; keep them. The L6 tasks ran the core binding,
  not an app journey, and the nightly passed with tasks missing. A green check said little about the product.

## Rules

1. **The unit of work is an outcome, not a ticket.** An outcome is a behaviour someone can watch on a device,
   written in `plan/outcomes/<name>.json` (goal, acceptance, constraints, reference tickets, proof tasks).
   `mise run t outcome <name>` (also `-json`) joins it to the plan and the checkout: the open frontier, parked
   branches, prior hand-offs, missing inputs and the tasks that prove it. A symbol probe locates code; it is not a
   build or a result. Tickets stay as the dependency graph, design record and progress notes, never as a queue of
   launches. Every open ticket belongs to an outcome; `mise run t outcome` lists outcomes in order and any open ticket
   none claims, which the custodian assigns before starting work.
2. **The custodian owns integration and the next observed failure.** It picks the first missing input on the path to
   a demonstration and confirms the design, prior verdict, implementation and build configuration before starting a
   builder. If the proof is unreachable, it starts the prerequisite instead. No fake success, no unrelated backfill.
3. **One builder carries an outcome across tickets and layers until it is demonstrated** or reaches a real decision.
   It reuses parked branches and hand-offs, keeps schema, boundary and shared-owner commits separate, and stops on a
   design mismatch under the feature's "What is wrong". The builder cap ("Accounts, ratio and windows") says how many
   run at once; reviews and verification may run beside them. Exceptions go to the owner in one batch with evidence, options and the cost to undo; an
   owner-only decision, deployment, account operation or spend still waits.
4. **Review by risk; block only on a defect or a named rule.** Independent review stays for custody, privacy,
   concurrency, migrations, wire contracts, boundaries and other high-risk work, including an intermediate step, and
   marked high even when the paths cannot show it. Security wins when both apply. Cite the binding rule for a block;
   preference between two conforming choices is advisory. Review the delta once; a remaining blocker stays open.
   Never merge past a missing review, check or gate.
5. **Proof is an app journey on a clean revision.** Replay journeys run on both installed apps, separate from
   bindings, previews and live staging. G1, G2a and G3 evidence stays separate; everything converges on the G4 owner
   walkthrough, then widens to the remaining features and cutover in RFC order. An outcome never closes from ticket
   counts. A missing nightly task fails the run; a checkout changed during the run earns no evidence. The command's
   output with its revision is the record, not a second ledger.

## Accounts, ratio and windows

- **Three accounts take every start, builders and reviewers alike, at Codex 1 : Claude 5 : Claude (Skribble) 1** (the
  owner's 5:1:1). Of each seven starts, five go to Claude (T3 instance `claudeAgent_builder`), one to Codex (`codex`)
  and one to Skribble (`claudeAgent_skribble_builder`). The ratio says where a start goes; the builder cap says how
  many run.
- **Each account has a 5-hour session window and a weekly window.** Read all three before each start:
  `claude -p "/usage"`, `env CLAUDE_CONFIG_DIR=$HOME/.claude-skribble claude -p "/usage"`, and Codex's
  `account/rateLimits/read` (the main checkout's `docs/scratch/cost/codex_limits.py`). Unknown or unreadable means
  no new start on that account.
- **A fresh build** needs its account under 80% of its session window and under its week's pacing line, a straight
  line from the week's start to 99.5% half an hour before its reset. **A review, fix or verification** needs only room:
  session under 98%. An account over its line passes its turn to the next account in the ratio.
- **The builder cap scales with the week's headroom** (owner, 2026-12-16: "enable agents to scale up/down builder cap
  based on weekly usage"). Combined headroom is the sum, over the accounts under 80% of their session, of how many
  points of the week each is under its pacing line. Under 3 points the cap is one builder; from 3 it is two, from 10
  three, from 20 four, the most the host has run. Headroom outranks the host's load (owner, 2026-12-19: "prioritise
  headroom over load"): a loaded host slows builds but never lowers the cap, and only a gate waits for a quiet host,
  since a load flake turns a gate red. A lower cap never stops a running builder; it holds the next start. An extra slot goes to the next missing input on an outcome's path that shares no files with a
  running builder's branch, else to the next outcome in order, never to the ready list. The main checkout's
  `docs/scratch/cost/pacing.py` reads the three windows and prints each account's line and headroom and the cap; the
  custodian reads it before each start and reports its table with each update to the owner.
- **Expiring headroom is spent first.** An account whose week resets within a day with room under its line takes the
  next bounded start (a review, a verification) out of turn.
- **A limit is routine.** A thread stopped by a limit keeps its worktree and resumes at the reset (T3 resumes it);
  never relaunch it on another account while it can still resume. If it has not resumed 15 minutes after its reset,
  or its account is over its pacing line, the custodian moves its work (its branch and hand-off, not the thread) to
  the next account. A thread itself never moves. Codex's full-reset credits are the owner's.

## Briefs

A brief cites this proposal and the outcome by path and names: the acceptance it owns, the reference tickets and their
hand-off files, the branches to reuse, the constraints, the commands that prove it, what must not change, and the
report's exact shape (SHA, evidence, remaining blockers, review needed). A Codex brief is literal: an intention
paragraph, numbered steps with exact commands, and no two rules that conflict. A builder waits on a build inside one
command (`mise run heavy -- ...`), never in a loop of model turns.

## Measuring

For the first week compare, per demonstrated behaviour: calls, uncached input, output, the windows each account used,
blocked launches, review rounds and elapsed time. Use only numbers from the selected sessions; mark a missing reading
unknown, report unfinished attempts separately, and never infer quota cost from tokens. The weekly sweep reviews the
80% reserve and the ratio against what was measured.

## Supersedes

- The dispatcher's queue as the source of launches (paused by STOP; never run beside this mode).
- Proposal 0021's one-agent-per-ticket and four-builder slots, and 0031's slice session as the launch unit. Feature
  files, their owners and "What is wrong" stay.
- The review recipes' rule that taste alone blocks.
