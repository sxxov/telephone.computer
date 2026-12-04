# 0031: A feature has one owner, who designs it whole and cuts its own slices

**Status:** accepted by the owner, 2026-11-23, with three rulings: no spending ceiling (the accounts are
subscriptions, so usage limits are the budget), every feature at once with no trial, and a bigger model for design
than for execution. Written by the owner's session; the agent efficiency consultant applies it. It replaces proposal
0021's unit of work, the ticket, and keeps 0021's caps on a session.

## What is wrong

The words already ask for ownership. Manifesto 1 says "you own the outcome, not the ticket", and `docs/plan.md` says
"a ticket is a goal, not a fence". The mechanisms say the opposite, and agents follow mechanisms.

1. **The unit we dispatch is the slice.** The lead splits each ticket to one agent under 80 calls before it starts
   (`docs/team.md`, "Budgets by mechanism"; the delivery lead's role file). The design is decided by whoever cuts
   the slices, and that is the lead, which builds nothing. Nobody who owns the feature sees it whole first.
2. **Flow owners exist only in a table.** `docs/team.md` has a "Flow owned" column, but a ticket has a role and a
   gate and no feature, and the queue assigns by role. "Feed the history ring" (V2-07) is part of a chat feature.
   It went to the core engineer with the mautrix engineer; the chat's owner draws the ring later, in V3-05, from
   numbers it had no part in choosing.
3. **Nothing stands between the RFC and the ticket.** The RFC is 24.9k words; a ticket averages 24 lines. Sessions
   do not persist, so a feature's design has no artefact to live in. Each builder meets the feature for the first
   time, through one slice of it, and is told to read only what the slice needs.
4. **Criticism has no outlet.** `docs/team.md` asks every report for "Doubts and criticism"; the builder brief cuts
   the report to 8 lines and drops them. A follow-up is a note in a ticket or a batch ticket unless it is a crash.
   V2-07's review found that the core sets a credit rule the RFC gives to the server, and the builder's answer was
   "unchanged until ruled". That is the system working as built.
5. **The budget is per ticket.** A fourth agent on a ticket is a "sizing miss", so the cheap move is to close the
   slice as written. Rethinking the feature has no budget line at all.
6. **Tickets describe our machinery more than the product.** 104 of sprint 2's 134 tickets were opened after its
   first day. Tooling and the test architect hold 58 tickets; chat UX, first run and memories hold 21.
7. **Every session runs on the same model.** The session that decides a feature's shape and the session that types
   a decided change both draw the big model's share of the week.

Roles do write proposals: 18 so far, most by builders. Each fixes one boundary or mechanism. None redesigns a
feature, because no session has ever been asked to look at one.

Two of these causes are recent and ours. Proposal 0021 priced the ticket, which was right about the review loop and
wrong about the unit. The builder brief of 2026-11-23 then cut reading and reporting to fit that price.

## Change

1. **The lead assigns features, never slices.** A feature is a behaviour a person can name: sending, the history
   ring, search, linking, a Space's memories. Tooling, harness and structure work stay tickets.
2. **A feature has one owner**: the flow's owner in `docs/team.md`, across every layer the feature touches. The
   lead names an owner where no flow covers it or two claim it. The owner decides the design. It builds outside
   its domain by that domain's recipe, or asks that domain's role for a slice; the other role builds to the
   owner's design and says so when it disagrees.
3. **A feature is one file**, `plan/features/<name>.md`, kept by `mise run t` as kind `feature`. A ticket names its
   feature in a `feature:` field. The file has four parts:
   - **Outcome.** What a person can do, in their words, and the evidence on a device that proves it.
   - **Design.** How it works across the core, the server and both apps, as built today.
   - **What is wrong.** What the owner would delete, redesign or stop doing, with evidence.
   - **Slices.** What is next, in order, each sized to one session.
4. **The owner's first session designs and writes no product code.** It reads the feature whole: the code on every
   layer, the RFC section, the parity rows, the open tickets. It writes the file. A redesign is the expected
   result of that session, never an exception to it; "keep it as it is" needs evidence too.
5. **The owner cards its own slices.** It orders, rewrites, merges and drops them, the existing tickets included.
   The lead orders features, holds the slots and the gate, and writes no slice's Notes.
6. **An owner session thinks; a slice session builds** ("Models by layer", below).
   - An owner session opens the feature and returns to it whenever slices have merged or one has stopped. It
     reads what merged against the design, makes the file true, answers each line under "What is wrong", and
     cuts the next slices.
   - A slice session starts from the feature file and builds one slice. It adds its doubts under "What is wrong".
     When the design does not fit what it finds, it stops and says why there. It never works around the design,
     and it never redesigns alone.
   - The file replaces the flow's batch ticket and the follow-up notes in tickets. Shipped slices leave the file;
     their commits are the record.
7. **Who rules on a redesign.**
   - Inside the feature: its owner. It decides, records why in the file, and builds.
   - Across a boundary, a shared owner or an RFC section: the chief architect, on a proposal. C152 already allows
     this; the RFC is locked against drift, never against a proposal.
   - Product behaviour: the owner of the project, from one digest line that names the options and what each costs
     to undo. The feature's other slices keep moving meanwhile.
   - A redesign says what it deletes. One that only adds is the habit the manifesto exists to break.
8. **A feature closes on its Outcome**, when the evidence exists on a device with a real account. Closing every
   ticket does not close it.
9. **No spending ceiling.** The accounts are subscriptions, so the budget is each account's usage week, which the
   dispatcher already paces. 0021's dollar targets per ticket go. A session keeps 0021's caps (150 turns, a
   hand-off at about 80 calls), because they bound the context each call resends. "A fourth agent is a sizing
   miss" goes: how many sessions a feature takes is its owner's call, and the lead reports sessions and calls per
   feature.
10. **Intake.** An owner cards slices in its own feature at any time. A new feature mid-sprint is the lead's call.

## Models by layer

The owner's ruling: the big model designs, a smaller one executes. The dispatcher picks the model from the kind of
session and the slice's risk; no ticket carries a model.

| Session | Claude | Codex |
| --- | --- | --- |
| Owner session: the design, and each return to the feature | `claude-opus-5-5` | none |
| A slice with `risk: high`, or one on a custody file | `claude-opus-5-5` | `gpt-6.2-sol` |
| Every other slice | `claude-sonnet-5-5` | `gpt-6.1-terra` |
| Review before a merge | `claude-opus-5-5` | none |

- **Why owner sessions stay on Claude.** Codex builds what a brief says and misses what it leaves unsaid (the
  owner's own finding, 2026-11-21). A design session is mostly what nobody said.
- **Why high-risk slices stay big.** They get a blocking review that judges taste as well as bugs. 0021 found the
  loop around a ticket, never the first pass, was where the money went; a small model that fails that review buys
  two big-model rounds to save one.
- **A slice is written for the model that builds it.** The owner names the recipe, the files, the done condition
  and what must not change. That costs the owner session more and is the price of the cheaper builder.
- **A slice goes up once, never around.** A small-model slice whose gate fails twice, or whose session stops on
  the design, goes to the big model with its hand-off. It is never given to a second small session.
- **This was tried and revoked.** On 2026-11-02 a Sonnet, Haiku and Opus split was dropped because "performance
  really suffered". Then a small model got a card and had to design it. Here it gets a design. The escalation
  target below is how we learn whether that difference is enough.

## What a feature file looks like

An illustration, built from V2-07's notes; the owner's own file would say more and say it better.

```markdown
---
id: history-ring
kind: feature
owner: chat-ux-engineer
status: building
---
## Outcome
A person sees how much of a chat is on the phone and can load all of it. Proof: on the owner's phone, a
40k-message WhatsApp chat goes from the first backfill to full, the ring moving, with the app killed twice.

## Design
(the three numbers on ObserveChat, who counts them, the full-sync command, the credit estimate, the drawer)

## What is wrong
- WhatsApp names no total, so the total is a lower bound and the credits read zero once the queue drains. A
  confirmation before a large chat's full sync cannot rest on them. I would drop the total and show ...
- The core prices a message in credits; RFC §8.4 gives pricing to the server. Proposal for the chief architect.

## Slices
1. V2-07 Feed the history ring (done, c27bb3baa)
2. ...
```

## What goes

- The lead sizing and splitting tickets, and writing their Notes.
- The batch ticket per flow, and "for the lead to card".
- The 8-line report as the only word a builder gets. It stays as a receipt; the thinking goes in the file.
- 0021's dollar targets per ticket, and "a fourth agent is a sizing miss".
- One model for every session.
- The reading rule's blanket reach: an owner session reads the feature whole, on purpose. Slice sessions keep it.
- The 40-line cap on proposals (`AGENTS.md`, `docs/team.md`, RFC §11.6), struck by the owner on 2026-11-23. A
  redesign is argued at the length its case needs.

## Cost and risk

- **The saving is unmeasured.** Nobody has measured what a Sonnet or Terra builder draws from a week here beside
  an Opus or Sol one. The first week measures it: each account's usage before and after, by layer.
- **A small model complies.** It will build a wrong design rather than say so, which is the habit this proposal
  removes. Item 6 keeps the judgement in owner sessions, and the owner's return reads what merged, so a wrong
  slice is caught one session later, never one feature later.
- **Owner sessions are new work.** About 15 design sessions at the start (a count of `docs/team.md`'s flows), then
  one return per batch of merged slices. They read more than any session today does.
- **Everything at once.** 69 todo tickets are regrouped on a model no feature has tried. The first week's numbers
  arrive after the whole queue has moved, so a wrong call here costs a week across every feature.
- **Rework.** A redesign that lands replaces work already paid for. Item 7's ruling weighs that against what the
  redesign deletes.
- **One long session is still wrong.** 0021 measured where the money went: 33 agents past 300 calls made 64% of a
  sprint's spend, each call resending about 185k of context. Ownership rides on the file and on who decides, never
  on a session that stays open.
- **The file can rot** into the docs nobody read in v1. A feature's owner session is not done until the file is
  true, and the weekly sweep reads the files of the features that merged that week.
- **One tooling ticket** for the kind, the field, and `t ready` listing features; one change to the dispatcher for
  the model by layer.

## Targets

Checked by the agent efficiency consultant at each gate:
- every product ticket names a feature;
- each feature's "What is wrong" was written by its owner, and each line in it is answered at the owner's next
  session;
- small-model slices that go up to the big model stay under 1 in 5. Above that the split costs more than it
  saves, and the consultant proposes where the line between the layers moves;
- sessions, calls and each account's usage are reported per closed feature and per layer.

## Rollout

1. Gate GS finishes as carded; nothing in flight changes. The stop-work is the owner's ruling of the same day.
2. When GS closes, the tooling ticket and the dispatcher's change land first. Then `AGENTS.md`, the builder brief,
   `docs/team.md`, `docs/plan.md` and the role files change in one commit, the proposal cap among them.
3. The held tickets do not return to the queue as they are. The lead lists the features and names each one's
   owner; every todo ticket gets its feature.
4. Every feature gets its design session, four at a time, those with a slice stopped half way first (V2-04's
   sending, V2-59). A feature's slices start when its file exists.
5. After one week the consultant reports the targets. This proposal is amended with what was measured.
