# `telephone.computer`

A messenger that behaves exactly like WhatsApp, because underneath it *is* WhatsApp, & later Instagram, Messenger, & whatever else [mautrix](https://github.com/mautrix/go) can bridge. On top of your chats, it keeps memories (small, immutable notes that cite the messages they came from) & reply suggestions that a team, called a Space, can share.

> [!NOTE]
> This project is **Heavily WIP**, & has mostly been my personal playground for agent work. It's where my experiments for evals & self-fulfilling agent workflows live, & documents various ways I've attempted/succeeded/failed at orchestrating agents to create something "not heavily vibe-coded".

## What's the point?

Ever been asked something in a chat, knowing full well the answer is three months up, in a different group, in a message someone else sent? That's the itch. telephone.computer keeps what's worth keeping as cited memories, & when a question arrives that your Space already knows the answer to, it offers a reply under the composer; tapping one fills the composer, but sending is always your call.

The end goals:

1. **Parity.** The chat is indistinguishable from the source app, from the first scroll to the first notification.
2. **Privacy by construction.** Sessions, keys, & raw history stay on the phone; raw content reaches the server only to make memories, & Space members never read the messages themselves.
3. **Memories you can trust.** Each one cites its sources, so editing a source invalidates only the memories citing it.
4. **One layer for every network.** WhatsApp first, then Instagram & Messenger, with any bridgev2 network after them being a recipe, not a project.

## Why v3?

Because v1 failed: a React Native app over ~157k lines of TypeScript, ~225k lines of tests, & 525k words of docs, whose backend never turned one real message into a memory. Every addition made sense where it was made, & together they sank it. The [manifesto](docs/manifesto.md) has the post-mortem & the [RFC](docs/architecture/rfc-v3.md) has the measurements; the short version is that v3 exists to subtract.

## How it's built

- **A Go core on the phone**, linked into both apps with gomobile. It owns everything that isn't drawing: the mautrix bridgev2 connectors, `core.sqlite`, the timeline, the outbox, sync, lifecycle, & the server client. The framework is used as designed, so an upstream bug is fixed upstream instead of wrapped.
- **Native apps that only draw & call the core**: SwiftUI on iOS, Jetpack Compose with Material 3 Expressive on Android.
- **One Go server binary** on Fly, with a SQLite file per tenant, replicated continuously to object storage. The phone is the durable queue, so there's no job system at all, & raw content lives only in request memory, inside `shared/sensitive/` types the linter guards.
- **One schema.** Every type, enum, route, & limit crossing a boundary is generated from protobuf in `schema/`, & every database row from SQL migrations through sqlc.
- **Tests at the seams that break.** Recorded, scrubbed WhatsApp traffic replays through the real connector code, & server tests run in process against the real database engine.

The process is held to the same standard as the code: a short [`agents.md`](agents.md), one recipe per kind of change, one reference module per shape, & work that counts only once its outcome is demonstrated ([proposal 0043](docs/proposals/0043-build-to-demonstrated-outcomes.md)), not when a ticket closes.

To poke around, run `mise trust`, then `mise run gen` to generate, `mise run check` before a commit, & `mise run gate` before a merge.

## Progress

As of 19 Dec 2026, about seven weeks after the RFC landed on 2 Nov. Excluding generated code & tests, that's roughly 23k lines of core, 17k of server, 10k of Swift, & 14k of Kotlin.

Work moves through gates. The counts below are tickets done towards each, not passes; so far only S0 (archiving v1's history) & GS have every ticket done.

| Gate | What it proves | Tickets done |
| --- | --- | --- |
| S1 | Foundations: check & gate run, seed cases recorded, restore drill passed | 25 of 27 |
| GS | Names, files, & comments follow the structure rules on every layer | 27 of 27 |
| G1 | A real WhatsApp message becomes a memory on staging, through the new core | 18 of 21 |
| G2a | The replay suite shows every v1 walkthrough defect fixed | 22 of 28 |
| G3 | The timeline never jumps & stays within its jank budget | 6 of 11 |
| G4 | My own walkthrough on my iPhone, against the parity checklist | 31 of 36 |
| G5 | The release-candidate checklist, on real accounts | 1 of 13 |
| Cutover | The new apps replace v0.x on my phone, & v1 leaves the tree | 2 of 4 |
| Networks | Instagram & Messenger in the one list, then Telegram | 0 of 4 |

For live numbers, run `mise run t progress`; the 18 outcomes sit in [`plan/outcomes/`](plan/outcomes), & what's next is in [the plan](docs/plan.md). The RFC guessed about two months of execution to G5; will it make that? Mayhap.
