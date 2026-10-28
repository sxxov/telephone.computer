# Decisions, blockers and the orchestrator

Linked from [AGENTS.md](../../AGENTS.md).

## Who decides what (C106)

**Delegated to the orchestrator:** how to read a card, the target architecture or a decision; correcting a card error (it
edits the plan and adds a ledger line); ordering work within the plan's rules; housekeeping on this machine (temporary
files, caches, toolchains); adding an exact-version dependency a card needs.

**Still the owner's:** product behaviour changes and new decisions; anything that costs money (Fly, paid Turso, OpenAI
beyond what a card authorizes); push or publication; account settings; deleting the owner's data; the owner steps in
plan064. An orchestrator answer never authorizes these. If one seems to, treat it as `owner_needed`.

**Owner instruction, 2026-10-12:** "do first, record it, revert if needed"; do not wait on Claude. This applies to delegated
engineering decisions: make the best supported decision, record it, continue, and reconcile or revert if a reply requires
it. Owner-reserved actions and the green gate remain required. Silence or elapsed time is not approval for an owner action.

## Blocking and stopping
If the card contradicts the code, a decision, AGENTS.md, or a requirement's product intent, or you hit any other reason to
block or stop, record the issue with lettered options. Mechanism text in requirement files (reservations, scratch volumes,
`/v1` routes, table names) is superseded by target.md and is not a contradiction. Never deliver a narrower behaviour
silently (AP-23). If an owner action, or a gate that cannot pass without loosening a check, prevents progress: set the task
to `blocked`, write one line under **Blockers** in plan064 (the fact, options and any reply), commit that, and stop; do not
start another task in the same run.

## The mailbox (used when the orchestrator is a separate session)
The orchestrator answers through a mailbox in the ignored `docs/scratch/` folder, and the owner sees every exchange there.
1. Write the question to `docs/scratch/codex-inbox/<UTC yyyymmddTHHMMSSZ>-<task id>.md`: a `.tmp` file first, then rename,
   so a half-written question is never read.
2. Headings: `Task` (the id); `Issue` (facts with evidence: commands, exit codes, short output, paths); `Options` (lettered,
   each with what it changes and costs); `Recommendation` (a letter and the reason). Never include credentials, `.env`
   values or message content.
3. For a delegated question, record the chosen option and continue without waiting. Watch
   `docs/scratch/codex-outbox/<same file name>` (event-based, no timeout); read each complete reply once and rearm.
4. The answer has `Decision` (a letter, `block` or `owner_needed`), `Instructions` and `Authority` (`delegated` or `owner`).
   Follow it, and cite the file name in the task's ledger lines when the decision changes what the card says.
5. Reconcile the reply with the recorded decision and revert if needed. `owner_needed` or an owner-reserved blocker follows
   "Blocking and stopping" above. No reply is not a reason to stop delegated engineering work.
