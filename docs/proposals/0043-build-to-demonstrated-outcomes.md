# 0043 · Build to demonstrated outcomes

Accepted by the owner on 2026-12-13: "pause implementation from the orchestrator, take over as custodian & implement
all your changes", then "document this & ensure agents follow it ... keeping in mind the original 5:1:1 ratio & usage
limit time quotas". This changes how work is assigned, launched, reviewed and paced. It does not change the locked
RFC, product decisions, source parity, commit order or checks. The legacy dispatcher stays paused by its local STOP
file; its leases, hand-offs, verdicts and branches are kept. A suspended gate is not evidence of a product failure.

On 2026-12-19 the owner requested “reify all of your suggestions into the workflow documented in this repository”
so fresh sessions can follow it. Use the [builder recipe](../../.claude/skills/carry-an-outcome/SKILL.md)
and the [custodian recipe](../../.claude/skills/coordinate-outcomes/SKILL.md) to apply it.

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

1. **Assign a demonstrable behaviour.** An outcome is a behaviour someone can watch on a device,
   written in `plan/outcomes/<name>.json` (goal, acceptance, constraints, reference tickets, proof tasks).
   `mise run t outcome <name>` (also `-json`) joins it to the plan and the checkout: the open frontier, parked
   branches, prior hand-offs, missing inputs and the tasks that prove it. A symbol probe locates code; it is not a
   build or a result. Tickets stay as the dependency graph, design record and progress notes, never as a queue of
   launches. Every open ticket belongs to an outcome; `mise run t outcome` lists outcomes in order and any open ticket
   none claims. Resolve unclaimed inputs against the proof they serve. Adding roots just to fill slots hides the gap.
2. **The custodian integrates and delegates product work.** Recover the active builders, finished work, gate and
   evidence before starting anything. Compare committed and uncommitted plan state with the real revision, code,
   commands and verdicts. Preserve unknown edits and establish their ownership before using them. Run named preflight
   in a clean checkout and record its revision. The CLI still reads the main checkout's plan. Confirm the next
   observed gap, and assign its first missing prerequisite if the journey cannot yet reach it.
3. **One builder carries the assigned behaviour across related tickets and layers.** The brief bounds its
   authority and permits continuing within that scope through intermediate passes, fixes, reviews, gates, ticket
   closures and session changes. Ownership ends at demonstration, a real decision, a measured context or resource
   limit, or an external blocker. Advance reachable proof while waiting. Continue the same builder when it can
   resume. Transfer the reviewed work and hand-off when it cannot. Keep small focused commits, test first on a bug,
   put schema, boundary and shared-owner commits first, and run every prescribed check per commit. A design mismatch
   stops the affected work under the feature's “What is wrong.” Batch owner-only decisions with evidence, options
   and the cost to undo. Owner authority and product, safety and custody constraints still apply.
4. **Review by risk; block only on a defect or a named rule.** Independent review stays for custody, privacy,
   concurrency, migrations, wire contracts, boundaries, shared-owner promotions, changes to a reference or recipe,
   upstream patches and dependency changes, including intermediate work. Mark high risk even when paths cannot
   show it. Security wins when both apply. Cite the binding rule for a block;
   preference between two conforming choices is advisory. Group small fixes in the current cycle. Have an independent
   reviewer check the fixes once, on the delta alone. If a blocker remains, keep the branch out of the gate and take
   that finding to the responsible reviewer or ruling authority for disposition. Preserve every required pass.
   Required proofs and specialist passes are prerequisites to the gate, alongside green checks and required code review.
   If already merged with evidence outstanding, report exactly what is missing, obtain it on the applicable revision
   and route any failure to the responsible builder. The later evidence cannot supply a pre-gate pass retroactively.
   Keep tests and product requirements intact.
5. **Proof is an app journey on a clean revision.** Replay journeys run on both installed apps, separate from
   bindings, previews and live staging. G1, G2a and G3 evidence stays separate; everything converges on the G4 owner
   walkthrough, then widens to the remaining features and cutover in RFC order. An outcome never closes from ticket
   counts. A missing nightly task fails the run; a checkout changed during the run earns no evidence. The command's
   output with its revision is the record. For a connected journey, carry the same app state from link into the chat
   imported by that link, through reading, back and resume. Never join separate installs or a reseeded inbox into
   one result. Seeded UI runs, preflight, binding and model tests each prove their own seam. Report replay, staging,
   live G4 and device evidence with their actual scope.
6. **Keep integration moving.** Start one gate at a time, clear blockers on the next proof first and keep its
   builder through reviews. Wait on actual job or review completion, without polling loops. Keep one short resumable
   hand-off per assigned outcome, updated in place with links to existing receipts. Batch plan-only commits daily
   unless a dependency or coordination change needs an earlier commit. Plan upkeep adds neither launch work nor gates.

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

A brief cites this proposal and the outcome by path. Give the bounded acceptance, base and current evidence, first
observed gap, reviewed work to reuse, exact next commands and proof, constraints, escalation and report shape. Give
explicit permission to carry the behaviour through related changes. For Codex, state the intention and give
numbered steps with exact commands. Use the [brief and hand-off examples](../../.claude/skills/coordinate-outcomes/references/brief-and-handoff.md).

## Measuring

Lead each owner update with demonstrated behaviour, revision and command evidence, then the next observable gap,
blocker, responsible builder and owner-only actions. Ticket IDs are references. Include the pacing table from
“Accounts, ratio and windows.” Use existing receipts and session records to measure calls, uncached input, output,
actual account windows, blocked starts, review rounds, waiting and elapsed time per demonstrated behaviour. Mark
missing readings unknown and report unfinished attempts separately. Never infer quota cost from tokens. The weekly
sweep reviews the 80% reserve and ratio against those measurements.

## Supersedes

- The dispatcher's queue as the source of launches (paused by STOP; never run beside this mode).
- Proposal 0021's one-agent-per-ticket and four-builder slots, and 0031's slice session as the launch unit. Feature
  files, their owners and "What is wrong" stay.
- The earlier fixed-call hand-off and last-branch-only review schedules. The locked RFC's design and check requirements stay.
