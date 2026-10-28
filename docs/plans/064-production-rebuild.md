# Plan064: production rebuild

Authority: C94–C105 (2026-10-09). Design: [target architecture](../architecture/target.md). Banned patterns: [anti-patterns](../architecture/anti-patterns.md). How to work: [agents.md](../../agents.md).

This plan replaces plans 001–063 as the work queue. Those remain historical context only.

## How to use this plan

1. Pick the first task whose status is `todo` and whose `deps` are all `done`. Tasks in different tracks may run in parallel when their `files` do not overlap.
2. Do exactly what the card says. If the card is wrong or blocked, set its status to `blocked`, write one line under **Blockers** naming the fact and the options, commit that, and end the run ([agents.md](../../agents.md) §2).
3. A task is `done` only when its **Acceptance** commands pass, the [agents.md](../../agents.md) step 7 gate is green (C116: related tests and static checks, not the full suite), and a commit exists. Record the commit hash in the status table. Where a card says "`bun run ci`", read it as that gate.
4. Every task must also satisfy the [definition of done](../../agents.md#definition-of-done).

Statuses: `todo`, `doing`, `blocked`, `done`. The executor is who should do it: `haiku` is a well-specified mechanical task, `orch` needs design judgement, and `user` needs the owner.

## Status

| ID     | Task                                                         | Deps                              | Exec       | Status  | Commit  |
| ------ | ------------------------------------------------------------ | --------------------------------- | ---------- | ------- | ------- |
| P0-01  | Quarantine v1 into `legacy/`                                 | —                                 | haiku      | done    | 35af629 |
| P0-02  | Bun matches `packageManager`                                 | —                                 | user       | done    | c94bfd7 |
| P0-03  | Portable test temp dirs                                      | P0-01                             | haiku      | done    | 9957126 |
| P0-04  | Test tiers by suffix; no hand-listed tests                   | P0-03                             | haiku      | done    | 13fe9ab |
| P0-05  | Contracts consumed from source; `parseResponse`              | P0-01                             | haiku      | done    | 0e268bb |
| P0-06  | `packages/server/common/platform`: logger, errors, deadline, retry, digest | P0-01                             | haiku      | done    | 69b1869 |
| P0-07  | Lint preset, size limits, import bans, ratchet list          | P0-04, P0-05, P0-06               | orch       | done    | f558b70 |
| P0-08  | Mutability parity with Tielot                                | P0-07                             | orch       | done    | 46523fc |
| P0-09  | `telephone.computer/wr-must-write` rule                               | P0-08                             | haiku      | done    | e68a1d8 |
| P0-10  | `scripts/guard.ts`                                           | P0-04, P0-07                      | haiku      | done    | 15112a9 |
| P0-11  | `knip` unused-code check                                     | P0-07                             | haiku      | done    | d2444c1 |
| P0-12  | `bun run ci` and workflow file                               | P0-08…P0-11                       | orch       | done    | 340b592 |
| P0-13  | Legacy defect fixes #5 #9 #11                                | P0-06, P0-15                             | haiku      | done    | 0411ddc |
| P0-14  | SOP, architecture, plan, decisions, skills                   | —                                 | orch       | done    | ab41213 |
| P0-15 | Fast default test selection (C107) | P0-04 | orch | done | dcdafa5 |
| P1-00 | Workspace layout and naming (C113) | P0-12 | orch | done | cb51681 |
| P1-00b | Rename new-code wire identifiers (C113) | P1-00 | orch | done | bb04e1e |
| P1-01  | `packages/server/api` skeleton                                          | P0-12                             | orch       | done    | 4416f6f |
| P1-02  | `packages/server/common/control-db` on Turso (C101)                        | P1-01                             | orch       | done    | 8f3d595 |
| P1-02b | Turso MVCC spike: local leg                                  | P1-07, P1-08                      | orch       | done    | 4096621 |
| P1-02c | Turso MVCC spike: remote leg and adoption gate               | P1-02b                            | orch, user | done    | 7a787d5 |
| P1-03  | Auth on control-db                                           | P1-02, P1-07                      | haiku      | done    | bc4354c |
| P1-04  | Groups, assignments, selection                               | P1-03                             | haiku      | done    | f51b9fb |
| P1-05  | `packages/server/common/tenant-db`: baseline, `TenantPool`, fleet migrator | P1-07                             | orch       | done    | a1eaf44 |
| P1-06  | Tenant provisioning as a job                                 | P1-04, P1-05                      | haiku      | done    | b3100d3 |
| P1-07  | `packages/server/common/jobs`, capabilities, control-job runner            | P1-02                             | orch       | done    | adead5e |
| P1-08  | Devices and upload locks                                     | P1-03                             | haiku      | done    | 6422076 |
| P1-09  | `packages/server/common/llm` gateway                                       | P0-12                             | orch       | done | 8174883 |
| P1-10  | `evals/` baseline                                            | P1-09                             | orch       | done | 0524903 |
| P1-11  | Two-replica e2e                                              | P1-04, P1-08                      | haiku      | done | 074b6bc |
| P1-12  | API container image                                          | P1-02                             | orch       | done | 15944ad |
| P1-13 | Sentry for the API (C111) | P1-01 | orch | done | 3e63a38 |
| P1-14 | Control DB request deadline | P1-02 | orch | done | 9595a91 |
| P1-15 | Tenant DB request deadline | P1-05, P1-14 | orch | done | 1c29839 |
| P1-16 | Retry Better Auth transactions on write contention | P1-11 | orch | done | 386ac2e |
| P1-17 | Distinct suggestion options | P1-10 | orch | done | 4d8688f |
| P1-18 | Chat registration and member listing | P1-04, M2d | orch | done | dd8330f |
| P2-01  | Fly Machines adapter and worker machine pool                 | P1-07                             | orch       | done | f63a01d |
| P2-02  | `packages/server/ingest-worker`                                         | P2-01, P1-05, P1-08               | orch       | done | 956ab2c |
| P2-03  | Window enqueue and device→worker routing                     | P2-02, P1-04                      | orch       | done | e99138b |
| P2-04  | Claim and commit protocol                                    | P2-03, P1-05                      | orch       | done | 2cad98c |
| P2-05  | Windowed extraction                                          | P2-04, P3-02, P1-10               | orch       | done | e59854c |
| P2-06  | Batched replyability                                         | P2-05                             | haiku      | done | b471846 |
| P2-07  | Source edits and deletes                                     | P2-05                             | orch       | done | 38fd254 |
| P2-08  | History import scheduling                                    | P2-04                             | orch       | done | 3a5b562 |
| P2-09  | Load test and cost model                                     | P2-05…P2-08                       | orch       | done | cc0d4d7 |
| P2-10  | Worker container image                                       | P2-02, P1-12                      | orch       | done | 299d7d7 |
| P2-11  | Media normalization                                          | P2-05, P1-09                      | orch       | done | 743e44c |
| P2-12 | Usage on failed model calls | P2-05 | haiku | done | fe66673 |
| P2-13 | Immediate edit invalidation | P2-07 | orch | done | 5587a37 |
| P3-01  | Memory vectors in tenant-db                                  | P2-04, P1-09                      | haiku      | done | 9c21057 |
| P3-02  | Owner search and memory context                              | P3-01                             | haiku      | done | 3ce499e |
| P3-03  | Group fan-out search with coverage                           | P3-02, P1-04                      | orch       | done | aa79f5e |
| P3-04  | Speaker and subject attribution                              | P2-05                             | orch       | done | d799558 |
| P3-05  | Cross-member sharing and memory browsing                     | P3-03, P3-04                      | orch       | done | 675ca9d |
| P3-05b | Memory text search                                           | P3-05                             | haiku      | done | f41e8ed |
| P3-06  | Suggestion cache and outbox invalidation                     | P2-06, P2-07, P3-03, P3-04, P3-05 | orch       | done | 0b93332 |
| P3-07  | Refinement (magic wand)                                      | P3-06, P2-03                      | haiku      | done | 508c2c4 |
| P3-09 | Tenant write schema gate | P3-05b | orch | done | 416f97f |
| P3-10 | Context calls in suggestion jobs | P3-06 | orch | done | ca24696 |
| P3-11 | Usage accounting gaps | P2-12 | orch | done | 2434598 |
| P3-12 | Worker commit waits out a migration | P3-09 | orch | done | 1d825f5 |
| P3-13 | Device change feed on the server (C120) | P1-04, P1-08 | orch | done | 726cce2 |
| P3-14 | Device revocation and group deletion | P3-13 | orch | done | 674fc8b |
| P3-08  | Cutover: delete `legacy/`                                    | P3-05, P3-07, P2-09, M3, M2e      | orch       | done | a17c30e |
| M0     | Android background notification feasibility (FCM)                    | —                                 | orch | done | 6fda0d6 |
| M0b | iOS notification extension feasibility | M0 | orch, user | blocked | |
| M1a | Go mobile test health | P1-00 | orch | done | eefe763 |
| M1     | Native read model and generated bridge                       | M1a                               | orch       | done | da854f1 |
| M1b    | Device message search                                        | M1, M2b                           | orch       | done | 75dbc2c |
| M2a    | App shell, local DB, API client                              | P1-03                             | orch       | done | e3b60a1 |
| M2b    | Chats and timeline                                           | M2a, M1                           | haiku      | done | b705c10 |
| M2c    | Composer, sending, drafts                                    | M2b                               | haiku      | done | 5367ebd |
| M2d    | Connections, groups, selection                               | M2b, P1-04                        | haiku      | done | 1f6e2be |
| M2e    | Suggestions, refinement, memory browsing                     | M2c, M2d, M3, P3-05, P3-07        | orch       | done | b241091 |
| M3     | Go sync service on the v2 API                                | M1, P2-07, P2-08                  | orch       | done | 121044d |
| M3b | Multi-device upload de-duplication | M3 | orch | done | 0eafef6 |
| M4     | Notifications path (M4a relay, M4b Android with FCM now (C119), M4c iOS with M0b) | M0, M3                            | orch, user | doing |         |
| M5     | Android bring-up and mobile e2e (M5a iOS now, M5b Android emulator with M0) | M2e, M3                           | orch       | done | 481da70 |
| M6     | Device data protection hardening (C102; M6a now, App Group with M4b) | M4                                | haiku      | doing |         |
| M2f | App defects the e2e flows found | M5a | orch | done | 7566fed |
| M3c | Wake parked chats when a paid group's chats change | M2f | orch | done | 5d42ce5 |
| M7 | Change feed on the device (C120) | P3-13, M3c | orch | done | 2c782d9 |
| M4d | Push doorbell for the change feed (C120) | M4b, M7 | orch | done | 3686b7e |
| M2g | App defects the Android flows found | M5b | orch | done | 9e752bf |
| M2h | Direct chat titles on real WhatsApp | M2g | orch | done | 1fb4757 |
| M2i | Timeline polish the Android runs found | M2h | orch | done | 0566942 |
| M3d | Direct media on the device: avatars and message media on real WhatsApp | M2i | orch | done | 2c2602e |
| M3f | Meta and Instagram avatars on the device | M3d | orch | done | fb85f03 |
| P3-15 | Account deletion | P3-14 | orch | done | 72be5a2 |
| M8 | Send photos, files and locations | M3f | orch | done | 8c5bc18 |
| M9 | Instagram and Messenger notifications | M4b, M8 | orch | done | 421997a |
| M10 | Unlink accounts, clear cached media, report import coverage | M9 | orch | done | 342db6b |
| P3-16 | Sign in with Apple and Google only (C126) | P3-15 | orch | done | 60caa52 |
| P3-17 | Memory actions for the final UI | P3-16 | orch | done | 129cd4b6 |
| P3-18 | Remember this | P3-17 | orch, user | done | d0aec6aa |
| M11 | Pairing code in a Live Activity and an Android PiP window | M10 | orch | done | 1b0b1af |
| UI-01 | Final UI foundation | P3-16 | orch | done | b34b807 |
| UI-02 | Chats and the workspace carousel | UI-01 | orch | done | 2a07225f |
| UI-03 | Conversation | UI-01, P3-17 | orch | done | 09e66ff9 |
| UI-04 | Reply sheet and long-press menu | UI-03, P3-18 | orch | done | 846fb4e5 |
| UI-05 | Search, chat search and memory sources | UI-01, P3-17 | orch | done | 5f811e88 |
| UI-06 | Chat settings | UI-03 | orch | done | 412fad05 |
| UI-07 | New workspace flow and plans | UI-02 | orch | done | 543e84fb |
| UI-08 | First run | UI-01, M11 | orch | done | 1362f43d |
| UI-09 | Settings | UI-01 | orch | done | c76a1f56 |
| UI-11 | Brand assets: app icon, splash, logo | UI-01 | orch | done | d8f01e7a |
| P3-19 | Native store billing (C129) | P3-17 | orch, user | done | 5b3ed678 |
| P4-01 | Fly.io deployment readiness (C129) | P3-16 | orch | done | 70ccd190 |
| P4-02 | Staging notification relay on Fly (C133) | P4-01 | orch | done | 3d8151d5 |
| P4-03 | Staging API, workers and databases on Fly (C133) | P4-02 | orch | doing | |
| P4-04 | Staging app build and the real backfill run (C133) | P4-03 | orch, user | todo | |
| P3-23 | Tell devices when a chat's memories finish clearing | P3-17 | orch | done | a931fd2c |
| BP-01 | Plan catalogue and store slots (C134) | P3-22 | orch | done | ac7d7fc0 |
| BP-02 | Seat limits (C134) | BP-01 | orch | done | fe86d2ec |
| BP-03 | Monthly message quota and import gift (C134) | BP-01 | orch | done | f11cf75c |
| BP-04 | Quota-aware history import (C134) | BP-03, FT-03 | orch | done | 7f84af93 |
| BP-05 | Sync status, plans and gift screens (C134) | BP-02, BP-04, NU-11, NU-12 | orch | done | 4174c981 |
| BP-06 | Store console runbook and enterprise grants (C134) | BP-01 | orch, user | blocked | 3e020fdd |
| BP-07 | Change a Space's plan in the app (C134) | BP-05 | orch, user | blocked | f076a120 |
| M12 | Platform policy safeguards (C130) | M10 | orch | done | 20cfe791 |
| M13 | Data the final UI needs | UI-02, UI-09 | orch | done | c9dacd1f |
| P3-20 | Memory search for the triage screen | P3-17 | orch | done | 433e7d4b |
| P3-21 | Space invite links and icons | P1-18 | orch | done | be6c2e08 |
| M14 | Source chat features for chat settings | M13 | orch | done | 06bcfbe9 |
| M15 | Send on Instagram and Messenger | M12 | orch | done | 5bca949d |
| P3-22 | Billing follow-ups | P3-19 | orch | done | fda9a977 |
| UI-10 | Final UI flows and milestone device run | UI-02…UI-09, M12, M13, P3-20, P3-21, M14, M15 | orch, user | doing | |
| M3e | Data race in the sync stream session | M3 | orch | done | b2b0d43 |
| FT-01 | Connector settings from upstream defaults | — | orch | done | bb0407e9 |
| FT-02 | First-run scenario harness | — | orch | done | e9d74e05 |
| FT-03 | Setup checklist in the sync service | — | orch | done | 99941df8 |
| FT-04 | The app on the checklist | FT-03 | orch | done | 70bce0b5 |
| FT-05 | One-request Space creation | — | orch | done | 2812d645 |
| FT-06 | Phone-import and memory-progress models | FT-03, FT-04 | orch | done | f154bd4c |
| FT-07 | Every wait has a deadline | — | orch | done | 6bc4d5e4 |
| FT-08 | Setup summary on the server | FT-03 | orch | done | ccb644af |
| FT-09 | First-run milestone flow | FT-04…FT-07, NU-11, NU-12 | orch | done | fbc3db03 |
| FT-10 | Per-Space memory progress | FT-06 | orch | done | e82ce03e |
| FT-11 | Repair the connector runtime's tagged Go tests | — | orch | done | 86bbf20b |
| FT-12 | ArkType predicate names stay unique in release bundles | DR-21 | orch | done | a48a536c |
| FT-13 | A stale session answers 401, not 500 | — | orch | done | 7092b980 |
| NU-01 | Design system: tokens, dark mode and text styles | — | orch | done | 178ac9d6 |
| NU-02 | SF Symbols and Material Symbols | NU-01 | orch | done | 1ca84a05 |
| NU-03 | Native controls behind the kit's props | NU-02 | orch | done | 0f883879 |
| NU-04 | Native navigation bar on chats and conversation | NU-03, FT-04, FT-07 | orch | done | 675a6503 |
| NU-05 | Native search and the Sources sheet | NU-04 | orch | done | ee2dfaaf |
| NU-06 | Message context menu and popovers | NU-04 | orch | done | a0ce4c70 |
| NU-07 | Keyboard, composer and the reply sheet | NU-06, FT-07 | orch | done | eba2cd59 |
| NU-08 | Message links, selection and a media viewer | NU-07 | orch | done | b8986731 |
| NU-09 | Settings as a native list | NU-04, P3-22 | orch | done | 88b9d346 |
| NU-10 | Chat settings as a native list | NU-04, M14 | orch | done | a9dc4ab1 |
| NU-11 | The new-Space flow and the Space screen | NU-04, FT-05, FT-06, P3-22 | orch | done | adc6de2a |
| NU-12 | First run and linking screens | NU-04, FT-04, FT-06, FT-07 | orch | done | eee5519c |
| NU-13 | Instagram and Messenger on the provider's login page | NU-12, FT-01, FT-03, FT-07 | orch | done | b3b81bdc |
| NU-14 | Native pairing surfaces | — | orch | done | 91cae05a |
| NU-15 | Glass cleanup; remove the hand-built kit | NU-05, NU-07…NU-13 | orch | done | e4a4eb8c |
| NU-16 | Mobile flows for the native UI and the milestone run | NU-14, NU-15, NU-17, NU-19, UI-10 | orch, user | doing | f7a88553 |
| NU-19 | Native forms and fields for the remaining lists | NU-15 | orch | done | a5f5d262 |
| NU-18 | Screen snapshots and a design review page | NU-15, NU-17, NU-19 | orch, user | done | 0384b8c3 |
| NU-17 | Neutral colours, no brand tint (C135) | NU-06, NU-11, NU-12 | orch | done | e31e6ca1 |
| DR-01 | Android: Material 3 Expressive foundation | — | orch | done | ff2aa564 |
| DR-02 | iOS: Simulator bring-up and Liquid Glass spec | — | orch | done | 5bc349a2 |
| DR-03 | First-run changes from the review | — | orch | done | 5b8e1141 |
| DR-04 | WhatsApp pairing as a picture-in-picture slideshow | — | orch | done | e5e5c9da |
| DR-05 | Inline suggestions, reply sheet and selection | — | orch | done | 090460e2 |
| DR-06 | New Space, plans, the Space screen and invites | — | orch | done | 15007e27 |
| DR-07 | Search, chat settings and settings | — | orch | done | d267537f |
| DR-08 | Android: Material 3 Expressive on every screen | DR-01, DR-03…DR-07 | orch | done | d96c67f3 |
| DR-09 | iOS: Liquid Glass on every screen | DR-02, DR-03…DR-08 | orch | done | cd50f36c |
| DR-10 | Both platforms captured for the next review (replaced by UL-31) | DR-08, DR-09, DR-13, UL-31 | orch, user | todo | |
| DR-11 | iOS: pairing guidance shown (Live Activity captured, PiP prototyped) | DR-02, DR-04, DR-09, UL-07b | orch, user | todo | |
| DR-12 | Ask refreshes all three suggestions | DR-05 | orch | todo | |
| DR-13 | Android polish left by the emulator review | DR-08 | orch | done | 6f1c525e |
| DR-15 | iOS fixes from the second review | DR-09 | orch | done | 96551f37 |
| DR-16 | Android fixes from the second review | DR-08, DR-13 | orch | done | fe900a7e |
| DR-17 | Shared fixes from the second review | DR-05, DR-06 | orch | done | 9ca36ae2 |
| DR-18 | iOS follow-up: bubble overlap and the reply sheet captures | DR-15, DR-17 | orch | done | 19bfe8fa |
| DR-19 | The reply sheet lift lands on the sheet edge on iOS | DR-17, DR-18 | orch | done | 69fa21e5 |
| DR-20 | "Some memories could not be read" in search | — | orch | done | ce7bcfb2 |
| DR-21 | Memory reads: 503 answers and the iOS memory sparkle | DR-20 | orch | done | 21ae28e6 |
| DR-22 | The reply sheet lift on Android lands on every open | DR-19 | orch | done | 8fd2bf41 |
| DR-23 | Suggestions from any tab; no stale reply strip after a restart | DR-22 | orch | done | 7460e1e6 |
| UL-01 | App rules written through ui.md | — | orch | done | 5ed8d7c5 |
| UL-02 | Theme v2: roles | — | orch | done | 7f825b07 |
| UL-04 | Catalogue pages, the Kit board and the usage script | — | orch | done | 6b1ccdce |
| UL-05 | Shared helpers (`src/lib`) | — | orch | done | 35f122be |
| UL-07 | Native groundwork and the dev clients | — | orch | done | b2977b0d |
| UL-07b | iOS dev client and the long-press shadow spike | UL-07 | orch | done | c1a10d48 |
| UL-08 | Kit skeleton: types and stub facades | UL-02 | orch | done | 95800013 |
| UL-03 | Lint rules and the suppressions ratchet | UL-08 | orch | done | 2471100b |
| UL-10 | Primitives | UL-04, UL-07, UL-08 | orch | done | d3fc55e3 |
| UL-11 | Buttons, links, bar actions and pills | UL-04, UL-07, UL-08 | orch | done | 2cb72b7c |
| UL-12 | Rows, lists and choice | UL-04, UL-05, UL-08 | orch | done | 30eb4992 |
| UL-13 | Fields and search | UL-04, UL-07, UL-08 | orch | done | 97386b9c |
| UL-15 | Identity and feedback | UL-04, UL-08 | orch | done | 78f2750d |
| UL-16 | Screen templates and the header stack | UL-10…UL-13, UL-15 | orch | done | 58967b94 |
| UL-20 | Chats on the kit (the pilot) | UL-16 | orch | done | c5f1e36a |
| UL-14 | Menus, sheets and the dialog service | UL-10, UL-11 | orch | done | cfa72747 |
| UL-17 | Shared patterns | UL-11, UL-12, UL-13, UL-15 | orch | done | 2c0827f9 |
| UL-21 | The conversation and Forward on the kit | UL-14, UL-17, UL-20 | orch | done | 116a0b12 |
| UL-22 | Search, Sources and the memory sheet on the kit | UL-14, UL-16, UL-20 | orch | done | 2f06fd38 |
| UL-23 | Chat settings and Settings on the kit | UL-17, UL-26 | orch | done | 299f4004 |
| UL-24 | First run, linking and pairing on the kit | UL-17 | orch | done | d3a530ec |
| UL-25 | New Space, plans, invite and the Space screen on the kit | UL-14, UL-17, UL-20 | orch | done | b9b558fa |
| UL-26 | The account says how it signs in | — | orch | done | 1a179436 |
| UL-27 | Kit polish from the screen cards | UL-22 | orch | done | 125fc1c2 |
| UL-30 | Remove the old kit | UL-21…UL-25, UL-27 | orch | done | f6a46eeb |
| UL-28 | Icons follow their text (C142) | UL-30 | orch | done | bf8c2e45 |
| UL-31 | Both platforms captured for the fourth review | UL-30, UL-28 | orch, user | todo | |
| UL-32 | The art director passes the app before the owner sees it (C142) | UL-31 | orch | doing | |
| UL-33 | Art director round 0: theme and type (AD-A) | UL-28 | orch | done | cf5e9bdc |
| UL-34 | Art director round 0: controls and glyphs (AD-B) | UL-28 | orch | done | 68fc0059 |
| UL-35 | Art director round 0: fields, lists, patterns, identity (AD-C) | UL-28 | orch | done | b5aea93e |
| UL-36 | Art director round 0: screens and flows (AD-D) | UL-28 | orch | done | d9dc7ff8 |
| UL-37 | Art director round 0: conversation and overlays (AD-E) | UL-28 | orch | done | 6c9325ea |
| UL-38 | Art director round 0: native views | UL-33…UL-37 | orch | done | c0155900 |
| UL-39 | Art director round 1: theme, type, catalogue, formats | UL-37 | orch | done | fa36de65 |
| UL-41 | Art director round 1: fields, lists, patterns, identity | UL-37 | orch | done | 01a357cb |
| UL-42 | Art director round 1: screens and flows | UL-37 | orch | done | b760894f |
| UL-43 | Art director round 1: controls and glyphs | UL-38 | orch | done | 8f558f55 |
| UL-44 | Art director round 1: conversation and overlays | UL-38 | orch | done | 7a93024a |
| UL-45 | Art director round 1: native views | UL-41, UL-43, UL-44 | orch | done | 491fef1e |
| UL-46 | Art director round 2: controls, theme, feedback, catalogue | UL-44 | orch | done | a6df5f80 |
| UL-47 | Art director round 2: lists, fields, search | UL-44 | orch | done | b3116de4 |
| UL-48 | Art director round 2: screens and flows | UL-44 | orch | done | 35559d9e |
| UL-49 | Art director round 2: native views and the conversation | UL-45 | orch | done | 25f94833 |
| UL-50 | Art director round 3: screens and flows | UL-49 | orch | done | ea33b73f |
| UL-51 | Art director round 3: the kit | UL-49 | orch | done | 3db2c304 |
| UL-52 | Art director round 3: conversation and overlays | UL-49 | orch | done | 2a091bc5 |
| UL-53 | Round 3 follow-ups: the scroll-edge crash and the fake chat's reactions | UL-52 | orch | done | 0373f3e0 |
| UL-54 | The chat row's account whole | UL-51 | orch | done | b0ed1c53 |
| UL-55 | Art director round 4: iOS scroll edges, bars and screens | UL-53 | orch | done | b442cfda |
| UL-56 | Art director round 4: conversation and overlays | UL-52 | orch | done | 5b6e6864 |
| UL-57 | Art director round 4: the kit | UL-51 | orch | done | 483ef04c |
| UL-58 | Art director round 5: iOS scroll edges, Android bars and pickers | UL-55 | orch | done | a463ae68 |
| UL-59 | Art director round 5: conversation and overlays | UL-56 | orch | done | 61aa49d4 |
| UL-60 | Art director round 5: the kit | UL-57 | orch | done | 5dcd33df |
| UL-61 | Art director checks: scroll edges, bars and screens | UL-58 | orch | done | 07d56894 |
| UL-62 | Art director checks: the conversation | UL-59 | orch | done | 24c0f6b5 |
| UL-63 | Art director checks: the kit | UL-60 | orch | done | 5cdffbdc |
| UL-64 | Owner feedback 1: the kit (loading convention, conversation ladder, field) | UL-63 | orch | done | 61565fce |
| UL-65 | Owner feedback 1: the glass composer, snackbar and suggestions | UL-62 | orch | done | 6f9b1d91 |
| UL-66 | Owner feedback 1: screens push on tap and load without jumps | UL-61 | orch | done | 05376cfc |
| UL-67 | Owner feedback 1, part 2: the conversation | UL-65 | orch | done | b145da98 |
| UL-68 | Owner feedback 1, part 2: the kit | UL-64 | orch | done | 67af2cdb |
| UL-69 | Owner feedback 1, part 2: screens load without jumps | UL-66 | orch | done | a924b9af |
| UL-70 | Tap to content no slower than before, with the conversation's first paint | UL-69 | orch | done | b145da98 |
| UL-71 | Owner feedback 1, part 3: the conversation | UL-70 | orch | todo | |
| UL-72 | Owner feedback 1, part 3: the kit | UL-68 | orch | todo | |
| UL-73 | Owner feedback 1, part 3: screens | UL-69 | orch | todo | |
| UL-74 | The second suggestion fades out again | UL-70 | orch | done | 2109bb20 |
| UL-75 | Skeletons only where content is missing: the sweep | UL-70 | orch | todo | |
| UL-76 | Tap to push within 280 ms on a quiet host | UL-71 | orch | todo | |
| AX-01 | Pick tests by what changed (C149) | — | orch | done | 6700bd48 |
| AX-02 | One dev CLI, `bun tc` (C149) | — | orch | done | c242adb2 |
| AX-03 | A short AGENTS.md (C149) | AX-01, AX-02 | orch | done | 0be42edf |
| UL-40 | The logic track | UL-32 | orch | todo | |

## Blockers

- UL-07b (2026-10-21): the iOS dev client and an Android rebuild need about 7.5 GiB and 6.5 GiB free disk to finish; free disk is about 2.5 GiB, taken by another project's builds and the shared emulator's image (not ours to clear). Owner step: free about 5 GiB or pause the other project's builds. Until then kit cards check Android only; iOS captures and DR-11 wait. Resolved 2026-10-27: with about 10 GiB free both dev clients were built in turn (`c1a10d48`).

- NU-16 (2026-10-18): the flows are rewritten (`f7a88553`) and pass three times in a row on the Android emulator in light at default text. Still open: dark and largest text, and the device checks, wait for a quiet emulator (another project's app, `io.backemote.babe`, was launched on `emulator-5554` over adb during the dark runs and interrupted them); iOS waits for the iOS Simulator (not installed, disk).
- DR-06 (2026-10-19): invite emails are built (C138) and off until the owner creates a Resend account, verifies the sending domain (DNS records) and supplies `EMAIL_API_KEY` and `EMAIL_FROM`; the links in them use the app scheme until the invite-link domain exists.
- BP-07 (2026-10-18): the in-app plan change is built (`f076a120`); a sandbox upgrade and downgrade per store on staging waits on BP-06's owner steps, and must confirm Play's `oldProductId` and deferred mode for a base-plan change within one subscription.
- BP-06 (2026-10-17): the runbook (`deploy/stores.md`) and enterprise grants are done (`3e020fdd`); a sandbox purchase per store waits on owner steps: Google Play developer account, payments profile, a signed `.aab` upload (needs the owner's upload key) and the slot subscriptions; App Store needs the Apple Developer Program first (postponed). A store-billing build variant (pilot grants off, `EXPO_PUBLIC_STORE_SLOTS` set) follows once products exist.
- Invite links (NU-11, 2026-10-17) keep the `telephone-computer://` scheme until the owner provides a domain for https Universal Links (iOS) and App Links (Android); owner step: choose the domain and host the association files, then a card switches the links.
- M0b, and M4's iOS physical-device evidence, wait for the paid Apple Developer Program, which the owner will buy at publication (C112).
- M4b and the relay's production (2026-10-14): a public HTTPS endpoint for the relay and a remote registration DB for its replicas are owner inputs (Fly/Turso spend, C70/C73). (The Dockerfile's targets were build-checked on 2026-10-14; see the ledger.)
- M0: no longer punted (C119, 2026-10-14): Android emulators with FCM are the test devices; physical Android evidence still needs a phone.
- M0 measurements (2026-10-14): FCM HTTP v1 refuses the relay's sends with 403 `IAM_PERMISSION_DENIED`; the OAuth exchange works, so the service account in `.secrets/google-fcm-service-account-key.json` lacks send permission. Owner step: grant it `roles/firebasecloudmessaging.admin` on project `telephone-computer` (with the Firebase Cloud Messaging API enabled), or replace the key with one for the `firebase-adminsdk` account from Firebase console → Project settings → Service accounts. **Resolved 2026-10-15:** the owner granted the permission; a relay send now gets 400 `INVALID_ARGUMENT` for a placeholder token instead of 403.
- M4b (2026-10-16): the real-WhatsApp timing run (C121) is an owner step at the next milestone. The owner links a WhatsApp test account on the emulator through a Cloudflare quick tunnel to the local relay; the APK must be rebuilt with `EXPO_PUBLIC_RELAY_URL` set to the tunnel origin.
- Billing (2026-10-17, P3-19): real purchases need App Store Connect products (the Apple Developer Program, postponed), a Play Console account with subscriptions, a Play Developer API service account, a Pub/Sub push subscription and an App Store Server API key. Plan design for several Spaces per Apple ID is the owner's (P3-22).
- Fly.io (2026-10-17, P4-01): before any deploy, the owner lifts C70/C71/C73/C80, sets up a Fly org with payment and a Turso plan, picks app names and hostnames, and chooses the region: Fly `sin` with Turso in Tokyo, or `nrt` for both, since Turso has no Singapore location. Secrets are listed in `deploy/secrets.md`.
- Google sign-in (2026-10-17): the owner signed in and approved; the orchestrator created the consent setup (External, Testing, the owner as the only test user) and three OAuth clients in project telephone-computer: Web (the token audience), iOS (`computer.telephone.messenger`) and Android with the public React Native debug SHA-1. The IDs are in the local `.env` only. A release Android client with the Play signing SHA-1 is still needed before launch.
- P3-16 (2026-10-16): Apple requires revoking its tokens at account deletion; that needs the Sign in with Apple .p8 key and the authorization code, so it waits for the key. Sign in with Apple needs the paid Apple Developer Program (C112) for a Services ID and key; Google sign-in needs OAuth client ids from the owner's Google Cloud project. Code and tests use a fake key set until then.
- Owner inputs needed when their cards come up:
  - **M0:** an Android phone or a Google Play emulator. The FCM credentials are already in `.secrets/` (supplied 2026-10-11): `google-services.json` (project `telephone-computer`, package `computer.telephone.messenger`) and `google-fcm-service-account-key.json`.
  - **M2a:** none. The Sentry DSNs are already in `.env` and `.env.example` (supplied 2026-10-11).

  Ask through the mailbox when a card needs one of them.
- `gomobile` is installed by the orchestrator when M1 first needs it.

## Execution protocol (orchestrator with Haiku workers)

1. The orchestrator sends one card per worker. The worker runs in an isolated git worktree on branch `rebuild/<card-id>`. It runs `bun install --frozen-lockfile --ignore-scripts`, unless the card changes dependencies.
2. The worker implements the card only. It commits on its branch with the subject from the card and reports:
   - files changed
   - commands run, with pass/fail counts
   - anything unexpected
3. The orchestrator reviews `git diff main...rebuild/<card-id>` against the card and the anti-patterns. It then merges into `main` and re-runs the acceptance commands on `main`. Only then does it mark the card `done`.
4. Cards that touch the same files run one after another. A rejected card is sent back with numbered review findings.

Codex follows the same loop without worktrees: one card, acceptance, commit, then update the status row.

---

## Phase 0: foundations (no product behaviour change)

Goal: every later change lands in a repository that a machine checks: a green CI gate, strict rules for new code, and v1 quarantined.

Rule for every card that creates a package or app: declare it in the root workspaces (`packages/*/*` and `legacy/packages/*` are workspace globs), add it as a `workspace:*` dependency wherever it is imported (including the root `devDependencies` for tests), run `bun install`, and commit `bun.lock`. This needs network access.

Exit:

- `bun run ci` is green on a clean clone.
- The legacy test suite passes at the same count as before, apart from tests explicitly quarantined with an owner and a date. The comparison uses the default selection; the slow tier is not run for phase exits (C108).

### P0-01 Quarantine v1 into `legacy/`

Why: new code must never be mistaken for, or mixed with, v1 (AP-01…AP-23).

First, before moving anything, record the baseline on Bun 1.4.2. Run `bun run build`, `bun run test` and `bun run test:build`, then write the pass, fail and skip counts and every failing test name to the ledger. Expected baseline failures include tests that need a local Go toolchain (`tests/ingest/observed-work-path.test.ts` runs `/private/tmp/telephone-go-toolchain/go/bin/go`).

Steps:

1. Move the v1 backend packages:
   ```
   git mv packages/control legacy/packages/control
   git mv packages/ingest legacy/packages/ingest
   git mv packages/storage legacy/packages/storage
   git mv packages/server/common/memory legacy/packages/memory
   git mv packages/server/common/suggest legacy/packages/suggest
   ```
2. Move the v1 test directories with `git mv` into `legacy/tests/`: `tests/{control,fixtures,ingest,integration,memory,storage,suggest,toolchain}`. Keep `tests/fixtures/terminal-binding.json` where it is: `tests/common/contracts/terminal-binding.test.ts` and the Go test `packages/client/messenger/modules/connector-runtime/go/localmatrix/terminal_binding_test.go` read it.
3. Move the two tests that import the v1 backend:
   ```
   git mv tests/common/contracts/first-original-admission.test.ts legacy/tests/contracts/
   git mv tests/client/messenger/ingest-preparation.test.ts legacy/tests/messenger/
   ```
4. Rename the moved package names to `legacy-control`, `legacy-ingest`, `legacy-storage`, `legacy-memory` and `legacy-suggest`. First confirm with `grep` that nothing imports the old names.
5. Update the root `package.json`:
   - workspaces become `["packages/*/*", "legacy/packages/*"]`
   - `build:backend`, `build:ingest`, `test`, `test:build` and `format:check` paths point into `legacy/`
6. Fix the imports that the move breaks:
   - `legacy/packages/*/src` importing `../../contracts/src/<m>.js` → `@common/contracts/<m>`. Add any missing `exports` entry, such as `./terminal-binding`, to `packages/common/contracts/package.json`.
   - `legacy/tests/**` importing `../../packages/common/contracts/...` → `../../../packages/common/contracts/...`.
   - `legacy/tests/**` importing `../../packages/client/messenger/...` → `../../../packages/client/messenger/...`.
   - Keep relative imports between legacy packages, and between legacy tests and legacy packages. They resolve unchanged.
   - Fix the non-import path references in moved files too. Find them with `grep -rn '\.\./' legacy/tests legacy/packages --include='*.ts' --include='*.json'` and check each:
     - `new URL("../../", import.meta.url)` used as the repo root, and `new URL("../../packages/client/messenger/…")` strings
     - dynamic `await import("../../packages/client/messenger/…")`
     - `resolve(import.meta.dirname, "../..")` in the toolchain smoke tests, which must still find the root `.build/`
     - tsconfig `extends` and `include` in `legacy/packages/*/tsconfig.json` (for example `../../tsconfig.base.json` becomes `../../../tsconfig.base.json`)
7. Add `legacy/packages/**/dist` wherever `packages/**/dist` appears: `tsconfig.json` exclude, `eslint.config.mjs` ignores, `.gitignore`, `.prettierignore`.
8. Add `legacy/README.md` with exactly three lines:
   - "Frozen v1 code."
   - "Do not add code here. Only plan064-listed fixes and deletions."
   - "Deleted at P3-08."
9. Create `tests/quarantine.json`. Every test that failed in the baseline gets an entry `{ "file", "owner": "codex", "reason", "until" }`, with `until` at most 14 days out (P0-10 enforces it). Until P0-04's runner reads the file, the baseline failures are simply expected.
10. Run `bun install` (lockfile workspace paths change), then `bun install --frozen-lockfile --ignore-scripts`.

Acceptance:

- `bun run lint`, `bun run typecheck` and `bun run typecheck:mobile` pass.
- `bun run build`, `bun run test` and `bun run test:build` match the recorded baseline counts and failing names.

Commit: `Move v1 backend and its tests into legacy`

### P0-02 Bun matches `packageManager` (owner action)

Done 2026-10-09. The owner installed Bun 1.4.2. `tests/ingest/context-transport.test.ts` passes 10 of 10 on it; on 1.3.9 it had 9 timeouts.

### P0-03 Portable test temp dirs

Why: hard-coded `/private/tmp` paths (76 lines in 57 files on 2026-10-09) only work on macOS, and tests leave directories behind (AP-10).

Steps:

1. Create `tests/support/tmp.ts` exporting:
   - `testTmpRoot(): string`, returning `realpathSync(process.env.TEST_TMP ?? "/tmp")`. The `/tmp` default keeps Unix-socket paths short, and it is `/private/tmp` on macOS.
   - `makeTempDir(prefix: string): Promise<string>`, which calls `mkdtemp(join(testTmpRoot(), prefix))`.
2. Replace every `/private/tmp` use under `tests/` and `legacy/tests/`:
   - bare `"/private/tmp"` literals and `mkdtempSync("/private/tmp/…")` calls → `testTmpRoot()` and `makeTempDir()`
   - canonical-path assertions (for example `tests/ingest/config.test.ts`) → paths built from `testTmpRoot()`
   - Go toolchain locations in `observed-work-path`: the `go` binary becomes `process.env.GO_BIN` (default `go` on `PATH`), and the test stops overriding `GOPATH`, `GOCACHE` and `GOMODCACHE`, so it uses the machine's Go environment; caches are never temporary directories. Keep `GOTOOLCHAIN=local`, `GOPROXY=off` and `GOFLAGS=-mod=readonly`.
3. Every test removes the directories it created when it ends (`afterAll` or `finally`). Today the e2e tests leave `telephone-staging-wss-*` and `telephone-context-responder-*` directories behind.
4. Make no other changes to the tests.

Acceptance:

- `grep -rn '/private/tmp' tests legacy/tests` is empty.
- `bun run test` matches the P0-01 result, and afterwards `ls /tmp | grep telephone-computer-` is empty.

Commit: `Use portable temporary directories in tests`

### P0-04 Test tiers by suffix

Why: the hand-maintained list silently excluded files, and live tests can spend money (AP-10).

Steps:

1. Rename every test file to `<name>.<tier>.test.<ext>` with `git mv` in the same directory, so relative imports stay valid. Pick the first tier that matches:

   | Tier   | Matches when the file…                                                                                                                                                                                                                                 |
   | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `live` | makes real network calls to OpenAI or Turso (on 2026-10-09 only `tests/integration/turso.test.ts`). Files named `openai-*`, `*-synthetic` or `turso` that use fake transports are not live, and reading a key only to hash or redact it does not count |
   | `e2e`  | spawns processes (`spawn`, `Bun.spawn`), starts servers (`Bun.serve`, TLS, WebSocket), uses `openssl`, or reads `.build/`                                                                                                                              |
   | `db`   | opens SQLite or libSQL (`createClient`, `Database`, `Kysely`)                                                                                                                                                                                          |
   | `unit` | anything else                                                                                                                                                                                                                                          |

2. Create `tests/support/live.ts` exporting `describeLive(name, requiredEnv, fn)`. It is `describe` when `LIVE_TESTS === "1"` and every `requiredEnv` key is set, and `describe.skip` otherwise. Wrap each live file's tests in it, and move any import-time environment checks (for example `turso.test.ts` throwing when `TURSO_TEST_DATABASE_URL` is missing) inside it.
3. Add `scripts/test.ts <tier>`. It runs `bun --no-env-file test .<tier>.test.` with one `--path-ignore-patterns` per `tests/quarantine.json` entry. For every tier except `live`, it also removes from the child's environment every key named in the repository's `.env*` files (key names only; values are never logged), because a parent `bun run` has already loaded `.env` into the inherited environment. For `live` it sets `LIVE_TESTS=1` and keeps the environment. Replace the root `test` script with:
   - `test:unit`, `test:db`, `test:e2e`, `test:scenario`, `test:live` = `bun scripts/test.ts <tier>`
   - `test` = `bun run test:unit && bun run test:db && bun run test:e2e`

   The `scenario` tier (`.scenario.test.`) holds the realistic-volume phase scenarios. It runs outside `test` and `ci`, and phase exits require it.

4. Files previously missing from the list (`turso`, toolchain smoke) now run in their tier.
5. Write the classification table into the commit body (file → tier → reason).

Acceptance:

- Every `*.test.*` file in `git ls-files` has a tier suffix.
- `bun run test` runs at least as many tests as before, apart from quarantined files, and failures match the baseline.
- `bun --no-env-file test .live.test.` reports skips, not failures.

Commit: `Classify tests into unit, db, e2e, scenario and live tiers`

### P0-05 Contracts consumed from source

Why: a clean clone failed typecheck because of the gitignored `dist`, and tests and production compiled different files (AP-08). Closed response schemas break installed apps (AP-11).

Steps:

1. In `packages/common/contracts/package.json`, use pattern exports: `"./*": "./*.ts"` and `"./http/*": "./http/*.ts"` (add `ws/*` and `native/*` the same way when those folders appear). Remove `build:contracts` from the root scripts and `build`. Delete `packages/common/contracts/dist` and its tsconfig emit settings.
2. Replace every relative import of `packages/common/contracts/...`, under `tests/`, `legacy/` and `packages/client/messenger/`, with `@common/contracts/<m>`.
3. Add `packages/common/contracts/parse-response.ts`. It exports `parseResponse<S>(schema, data)`, which:
   - accepts undeclared keys at every depth without rejecting them (ArkType `onDeepUndeclaredKey("ignore")`; `"delete"` cannot build unions with overlapping branches). Unknown keys pass through untyped, so callers copy declared fields rather than storing or forwarding a parsed response whole. Only a top-level `kind` union maps an unknown `kind` to `unsupported`
   - maps a failed match to `{ kind: "unsupported" }` when the schema is a union whose branches each have a literal `kind` and the input's `kind` is a string not among them
   - returns `ArkErrors` for any other mismatch

   Add unit tests in `tests/common/contracts/parse-response.unit.test.ts`.

   Treat ArkType `Type` as an infrastructure handle in `tooling/eslint/require-parameter-mutability.mjs`: a declared type or type parameter's base constraint resolves to symbol `Type` with a declaration under `arktype` or `@ark/` in `node_modules`. Classify it as `plain`; never match by name alone. Add a valid `schema: S` with `S extends Type` case and an invalid unwrapped object case to the existing lint tests. Nothing else changes. Use `schema: S` with `S extends Type` in `parseResponse`, with no casts.

4. Add `packages/common/contracts/http/app-version.ts`:
   - the `APP_VERSION_HEADER = "x-telephone-app-version"` constant
   - the `UpgradeRequired` schema `{ kind: "upgrade_required", minVersion: string }`
5. Do not change messenger call sites; M2a does that.
6. Add `scripts/contract-snapshots.ts`, which writes the JSON Schema of every exported schema to `packages/common/contracts/snapshots/<module>.json`, converting constraints JSON Schema cannot express through ArkType's `fallback` option into the structural base plus an `x-unjsonifiable` list of constraint codes (never skipping a schema; the constraints themselves are covered by unit tests), and `tests/common/contracts/snapshots.unit.test.ts`, which fails when the generated schemas differ from the committed snapshots (target §8). Updating a snapshot is a deliberate commit whose body says whether the change is breaking; a breaking change needs a new route version.
7. Verify that Metro can bundle the source-consumed contracts. If Metro cannot resolve the `./x.js` specifiers in contracts source to `.ts` files, switch contracts to extensionless relative imports with `moduleResolution: "bundler"` (this card allows it) and re-run:
   ```
   cd packages/client/messenger
   bunx expo export --platform ios --output-dir "$(mktemp -d)"
   ```

Acceptance:

- `rm -rf packages/common/contracts/dist`, then `bun run typecheck`, `typecheck:mobile` and `test` pass.
- The Expo export succeeds.

Commit: `Consume contracts from source and add tolerant response parsing`

### P0-06 `packages/server/common/platform`

Why: shared, tested replacements for hand-rolled infrastructure (AP-04, AP-06, AP-13, AP-14).

Files: `packages/server/common/package.json` (name `@server/common`; `exports` per module) and `packages/server/common/platform/{logger,errors,deadline,retry,digest}.ts` (no dependencies, only `node:crypto`). Tests: `tests/server/common/platform/*.unit.test.ts`. Add `"@server/common": "workspace:*"` to the root `devDependencies` so tests can import it, run `bun install`, and commit `bun.lock`.

| Module     | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `logger`   | `createLogger({ service, sink?, strict? })` returns `{ debug, info, warn, error }(event, fields)`. `event` matches `/^[a-z]+(\.[a-z_]+)+$/`. Allowed `fields`: `requestId`, `jobId`, `tenantId`, `groupId`, `deviceId`, `machineId`, `kind`, `state`, `code`, `errorClass`, `attempt`, `count`, `bytes`, `durationMs`, `status`, `method`, `route`, `model`, `task`, `tokensIn`, `tokensOut`, `costMicros`, `schemaVersion`, `port`. Strings must match `/^[A-Za-z0-9_.:\/-]{1,128}$/`; numbers and booleans pass. In strict mode (default when `NODE_ENV === "test"`), an unknown field or bad value throws; otherwise it is dropped and `droppedFields` is added. The sink defaults to one JSON line on stdout. |
| `errors`   | `errorFields(e: unknown)` returns `{ errorClass, code? }`, never the message. `class AppError extends Error { code: string }`, constructed as `new AppError(code, { cause })`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `deadline` | `deadline(ms, parent?)` returns `AbortSignal.timeout(ms)` without a parent, and `AbortSignal.any([parent, AbortSignal.timeout(ms)])` with one. |
| `retry`    | `retry(fn, { attempts, baseMs, maxMs, isRetryable, retryAfterMs?, signal, random?, sleep? })`: full-jitter exponential backoff that honours `retryAfterMs(error)` and stops on abort; `random` (default `Math.random`) and `sleep` (default a signal-aware timer) are injectable so tests are deterministic. |
| `digest`   | `canonicalJson(value)` (sorted keys; rejects `undefined`, functions and non-finite numbers) and `digest(domain, value)` = SHA-256 hex of `domain + "\u0000" + canonicalJson(value)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Acceptance:

- `bun test tests/server/common/platform` passes, with at least 3 tests per module, including the rejection paths.
- `bun run typecheck` passes.

Commit: `Add platform logging, errors, deadlines, retry and digests`

### P0-07 Lint preset, size limits, import bans, ratchet list

Why: makes AP-04, AP-06, AP-07, AP-08 and AP-14 mechanical.

Steps:

1. Add the dev dependency `typescript-eslint@8.70.1` (matches the installed parser and utils).
2. Write `eslint.config.mjs` in three layers:
   - **Base, all TypeScript:** parser and project, `noInlineConfig: true`. The existing mutability rule stays until P0-08.
   - **Safety, everything except `legacy/**`:** the four typed rules apply to TS/TSX; the `no-restricted-syntax` and `no-restricted-imports` bans apply to JS/MJS/TS/TSX
     - `@typescript-eslint/no-floating-promises`, `no-misused-promises`, `only-throw-error` and `switch-exhaustiveness-check`
     - `no-restricted-syntax` banning:
       - `CatchClause:not([param])`
       - `JSON.parse(JSON.stringify(...))`
       - `structuredClone` outside `packages/server/common/platform`
       - `console.*` outside `packages/server/common/platform` and `scripts/`
       - `setTimeout`/`setInterval` in `packages/server/{api,ingest-worker,notification-relay}/**` outside their `src/schedulers/**`
       - `fetch(` in `packages/server/common/{memory,suggest}` and in `packages/server/{api,ingest-worker,notification-relay}/**` outside their `src/adapters/**` (AP-13)
     - `no-restricted-imports` banning `**/packages/*/*/**`, `../../*/src/**`, `../../../*/src/**`, `../../../../*/src/**`, `../../../packages/*/*/**`, `**/legacy/**`, `legacy/**` and `legacy-*`, in non-legacy files. `tests/client/messenger/**` may import `../../../packages/client/messenger/src/**` to exercise the app.
   - **Shape, JS/MJS/TS/TSX except `legacy/**` and files in `tooling/legacy-files.json`:**
     - `max-lines` 400, or 800 for tests (`skipBlankLines`, `skipComments`)
     - `max-lines-per-function` 80 (off for tests)
     - `complexity` 15
     - `max-depth` 4
3. Generate `tooling/legacy-files.json` from the files that currently violate the shape rules. Expect `packages/client/messenger/App.tsx` and other `messenger` files, `packages/common/contracts` files, and over-long tests (for example `tests/common/contracts/observed-work.test.ts` at about 1,300 lines). Report the list in the commit body. If a safety rule has more than 40 violations in non-legacy files, add those files to the list for that rule too and report the counts. Otherwise fix the violations.
4. Add one deliberately invalid fixture per new rule under `tests/lint/fixtures/<rule>/invalid/`, plus a test asserting each rule fires. The existing harness `tests/lint/parameter-mutability.test.mjs` expects every invalid fixture to fire only the mutability rule, so give it its own folder or generalise it. App-scoped syntax rules are proven by resolving the configuration for a `packages/server/<app>/...` path (`calculateConfigForFile`) and linting a physical fixture with exactly those resolved rules. Also add `.claude/**` to the global ignores.

Acceptance: `bun run lint` passes, and the lint tests prove that every rule fires.

Commit: `Enforce safety, size and boundary lint rules for new code`

### P0-08 Mutability parity with Tielot

Why: `wr`/`re` must carry meaning (C100, AP-16). Reference: `~/Documents/projects/tielot/src/utilities/type/mutability` (read-only).

Steps:

1. In `types/mutability.d.ts`, keep `r` and `wr` as they are. Make `Mark`'s phantom key `readonly`. This deviates from Tielot so that `r<Union>` stays readonly after TypeScript distributes the intersection and drops the alias (probe in 20261010T130759Z-P0-08). Make `re<T> = Readonly<T> & Mark` so the alias survives for the lint allowlist. Add:
   ```ts
   namespace wr {
     type unsafe<T> = T extends r<infer U> ? U : WritableDeep<T>;
   }
   ```
   with the Tielot doc comment.
2. Replace `telephone.computer/require-parameter-mutability` with `@typescript-eslint/prefer-readonly-parameter-types`:
   - `allow`:
     - `"r"`, `"re"`, `"wr"`
     - lib `ReadonlySet`, `ReadonlyMap`, `ReadonlyArray`, `AbortSignal`, `Request`, `Response`, `Headers`, `URL`, `WebSocket`
     - package `kysely`: `Kysely`, `Transaction`
     - package `@libsql/core`: `Client` (`@libsql/client` re-exports it from `@libsql/core`)
     - package `bun`: `ServerWebSocket`
     - package `arktype`: `Type` (ArkType schemas are immutable handles; see P0-05)

   `prefer-readonly-parameter-types` matches type-alias allow entries by name before checking their package (typescript-eslint 8.70.1). Derive the allow-entry names into a `no-restricted-syntax` ban on local type aliases and interfaces with those names (except `types/mutability.d.ts`), so provenance holds.

   Later cards add handles only by name (Phase 1 rules).
   - `checkParameterProperties: true`
   - `ignoreInferredTypes: true`
   - `treatMethodsAsReadonly: true`

   Apply it to all TypeScript, including `legacy/**`. If `legacy/**` produces more than 30 violations, disable it for `legacy/**` only and report the count.

3. Delete `tooling/eslint/require-parameter-mutability.mjs`. Remove `tooling/eslint/require-parameter-mutability.mjs` from `tooling/legacy-files.json`; make no other ratchet changes. Rewrite `tests/lint` so it proves:
   - a mutable object parameter without a wrapper fails lint
   - `r<T>` mutation fails typecheck
   - `wr<T>` passes
   - union intent per member and as a whole both pass; a member without intent fails; an intersection with a written part passes only when wrapped whole in `wr` (`r<A> & wr<B>` fails); `readonly T[]` passes shallowly as in Tielot; `wr.unsafe` keeps declared-readonly fields (expected compiler rejection) and unlocks `r`-added readonly
   - an inferred callback parameter is not flagged
   - `wr.unsafe` compiles
   - allowlisted handles pass
4. Move `ownership.*` and `allocation.bench.ts`, which imports them, to `tests/lint/`.

Acceptance: `bun run lint`, `bun run typecheck` and `bun test tests/lint` pass.

Commit: `Restore Tielot parameter mutability semantics`

### P0-09 `telephone.computer/wr-must-write`

Why: `wr` must mean "this function writes this argument" (AP-16).

Rule `tooling/eslint/wr-must-write.mjs`. For each parameter annotated `wr<…>` or `re<…>`, it reports `"'{{name}}' is declared {{wrapper}}<> but never written; declare r<>."` unless the function body contains at least one of:

- an assignment, update or `delete` whose target is a member expression rooted at the parameter, or at a `const` alias initialised from a member of it (one level);
- a call whose callee is a member expression rooted at the parameter or alias. A method call counts as a possible write.
- the parameter passed as an argument where the resolved parameter type (via the type checker) is annotated `wr<…>` or `re<…>`;
- the parameter escaping: returned, assigned to a property, or pushed into a collection, including object-literal property values and array-literal elements. Escapes count only for expressions whose type may hold a reference. Primitive, literal, enum, all-primitive union and branded-primitive types do not count; `unknown`, `any` and unconstrained type parameters do.

For `re<…>`, only below-root evidence counts (subtree writes, subtree method calls, subtree handoffs and escapes, or the whole root passed to an `re` parameter); root writes, root method calls, whole-root escapes and whole-root handoffs to `wr` do not. Intent is checked per represented wrapper in unions, intersections and resolved aliases. Lexical references in nested functions count; shadowed names do not; bodiless signatures are skipped.

Assertions (`as`, `satisfies`, `!`) and parentheses are transparent when locating a write target.

The rule's own semantics are tested in isolation; full-config fixtures use only forms the readonly policy accepts (agents.md §5).

Fixtures cover each write form, each escape form, a never-written case and an alias case. Enable the rule for everything except `legacy/**`.

Acceptance: `bun test tests/lint` covers the fixtures, and `bun run lint` passes.

Commit: `Require wr parameters to be written`

### P0-10 `scripts/guard.ts`

Why: rules that lint cannot express. Run it as `bun scripts/guard.ts`. Each check is an exported pure function, unit-tested in `tests/scripts/guard.unit.test.ts` against temporary fixture trees.

Checks:

1. `Bun.version` equals the `packageManager` version.
2. `tooling/legacy-files.json` adds nothing compared with `git show $RATCHET_BASE:tooling/legacy-files.json` (default `HEAD`; the CI workflow sets the pull request's base), and every listed file exists.
3. No `/private/tmp` under `tests/` or `legacy/tests/`.
4. Every test file has a tier suffix. Every `.live.` test imports `describeLive`.
5. In `packages/*/*`:
   - every workspace package import is declared in that package's `package.json`
   - the declared workspace dependencies follow the layering in target §2
   - nothing imports from `legacy/`
6. Outside `legacy/` and the ratchet list:
   - no `over_budget` or `exceeds budget` (`packages/common/contracts/terminal-binding.ts`, a legacy contract deleted at P3-08, is exempt by name)
   - no `fixture`, `planned_local` or `synthetic` identifiers in `packages/**`
   - no `Refresh sample`, `account window` or `page depth` in `packages/client/messenger/src`
7. `.env.example` contains every environment key read by the service config modules: today `legacy/packages/{control,ingest}/src/config.ts`, later `packages/server/*/src/env.ts`.
8. Every `tests/quarantine.json` entry has `file`, `owner`, `reason` and an `until` ISO date within [today, today + 14 days] (UTC, inclusive), so an entry can never be set more than 14 days ahead, and every listed file exists. `scripts/test.ts` (P0-04) excludes them.
9. No `.assert(` call on a value named `response` or `payload` in `packages/client/messenger/src` (AP-11). Existing calls are counted in `tooling/response-assert-baseline.json` (19 in `packages/client/messenger/src/data/control.ts` on 2026-10-11, corrected from a line-based miscount by AST inventory), which may only shrink. Parentheses, `!`, type assertions and `satisfies` around the argument or callee are transparent.

Lexical checks read tracked source files, and the guard's matcher data is built from split strings. Check 6(b) is identifier-only (AST). Check 9 flags `.assert(response | payload | x.response | x.payload)`.

Also fix the current drift: add `INGEST_RPC_SECRET`, `INGEST_*` and `FLY_MACHINE_ID` to `.env.example`, with placeholder values.

Acceptance: the guard passes on `main`, and its unit tests prove that each check fails on a bad fixture tree.

Commit: `Add repository guard checks`

### P0-11 `knip`

Why: built-but-unwired code (AP-02, AP-09).

Steps:

1. Add the dev dependency `knip` at the exact current version.
2. `knip.jsonc` covers the workspaces `packages/*/*`. Ignore `legacy/**`.
3. Run it in production mode (`knip --production`) so that exports used only by tests are reported.
4. Fix what it reports outside frozen files. Whole files proven unused may be deleted even if ratchet-listed, removing their ratchet entries; unused exports inside frozen files are recorded in Knip's ignore with the M-card that replaces them. For example, delete `packages/client/messenger/src/features/conversation/LocalInbox.tsx` after confirming with `grep` that nothing imports it. Record any remaining findings by file in `knip.jsonc` `ignore`, with a one-line comment per entry. Do not add them to `tooling/legacy-files.json`, which only shrinks.

Each consuming card removes its matching `knip.jsonc` ignore entry when it lands.
A single-export `@public` tag with a removal note is preferred over a file ignore.

Acceptance: `bun run knip` passes.

Commit: `Detect unused files and exports`

### P0-12 `bun run ci`

Script order:

1. `bun scripts/guard.ts`
2. `format:check`: Prettier over `js`, `mjs`, `cjs`, `ts`, `tsx`, `mts`, `cts`, `json`, `jsonc`, `yml` and `yaml` code and configuration (`packages`, including frozen Messenger files, `tests`, `scripts`, `tooling` and root config files). `.prettierignore` excludes `docs/`, `legacy/`, Markdown, `bun.lock`, generated output (`packages/common/contracts/snapshots/**`, `.build/`, `dist/`) and exact-byte fixtures found by a raw-read/hash/byte-comparison inventory. Make a separate formatting-only commit, `Format code with Prettier`, containing only formatting changes and `.prettierignore`; list exact-byte exclusions in its body. Its gate is lint, root typecheck, mobile typecheck, build, unit and db tests, with foreground numeric exits; the final full CI run covers e2e.
3. `lint`
4. `typecheck`
5. `typecheck:mobile`
6. `knip`
7. `test:unit`
8. `test:db`
9. `build`
10. `test:e2e`

Use `--no-env-file` at every stage, preserving this order.

Add `.github/workflows/ci.yml`: `actions/checkout`, `actions/setup-go` with Go `1.27.1`, and `oven-sh/setup-bun@v2` reading `package.json`, using current action major versions verified from their official repositories. Run `go mod download` with `GOFLAGS=-mod=readonly` in `packages/client/messenger/modules/connector-runtime/go` before `bun install --frozen-lockfile --ignore-scripts` and `bun run ci` on `ubuntu-latest`. Add OpenSSL/compiler setup only if the official image inventory lacks them. Cite action versions and source URLs in the commit body. The file is ready for when publication is authorized; nothing is pushed or executed on a runner.

Acceptance: `bun run ci` exits 0 on the final dirty tree; commit, then create a fresh `git worktree add` of that commit under `/private/tmp`, run `bun install --frozen-lockfile --ignore-scripts && bun run ci` in the foreground with numeric exit 0, and remove the worktree. Record done only after the fresh run passes; ask the orchestrator before repairing a fresh-run failure. Evidence is local CI only; the workflow has not been executed.

Owner sequencing (2026-10-11): after the `Add the ci gate` commit, P0-15 runs before this card's fresh-checkout acceptance. That acceptance then runs once, on P0-15's commit, with `bun run ci` and `bun run test:slow`, and P0-12 and P0-15 are recorded together.

Commit: `Add the ci gate`

### P0-13 Legacy defect fixes

Apart from moves, deletions and the mechanical test edits in P0-01, P0-03, P0-04 and P0-05, these are the only edits allowed inside `legacy/`. Each fix gets a test that fails before it and passes after.

- **#9, swallowed errors (diagnosability only).**
  - **Where:** the 19 bare `catch {` blocks in `legacy/packages/control/src/http.ts`, the startup catch in `legacy/packages/control/src/index.ts`, and the `catch` blocks in `legacy/packages/ingest/src/index.ts`.
  - **Fix:** bind the error, log `errorFields(error)` with `route` through a module-level `createLogger({ service: "control" })` (or `"ingest"`), and rethrow startup failures as `new AppError("startup_failed", { cause: error })`.
  - **Keep:** response bodies and status codes unchanged. The frozen v1 app depends on them, and the correct 500 mapping lands in P1-01.
  - **Test:** a handler whose service throws logs one `http.handler_failed` line with `errorClass` and no message text.
- **#5, cache revision self-comparison.**
  - **Where:** `legacy/packages/control/src/ingest-reservations.ts` around lines 1367–1368.
  - **Fix:** pass `OPENAI_SUGGESTION_MODEL` and `OPENAI_SUGGESTION_PROMPT`, the constants the publish path writes at around line 5752, instead of `saved.model_revision` and `saved.prompt_revision`.
  - **Test:** a publication whose stored `prompt_revision` is older reads as `missing`.
- **#8, valid output discarded when usage is unknown: moved to P1-09.**
  - **Why:** known usage is part of the v1 result types (`KnownExtractionUsage`) in all three OpenAI clients and the control-plane commit path, so a legacy fix is larger than a defect fix and belongs with the new gateway. The gateway requirement is in target §6.1.
- **#11, drafts lost on restart.**
  - **Where:** `packages/client/messenger/src/data/drafts.ts`, plus a new `packages/client/messenger/src/data/draft-persistence.ts`.
  - **Fix:** add an injected `DraftPersistence` interface (`load()`, `save(key, draft)`, `remove(key)`) and `DraftStore.open(persistence, onPersistError)`, which loads drafts and keeps the synchronous read API.
    - Writes go through to persistence, serialized per key, and failures call `onPersistError`.
    - The expo-sqlite implementation uses `telephone-local.db` with `CREATE TABLE IF NOT EXISTS composer_drafts(draft_key TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL)`, following the existing local-DB pattern. Versioned local migrations arrive in M2a.
    - `App.tsx` shows "Drafts could not be saved on this device." when `onPersistError` fires.
    - Send submissions stay in memory.
  - **Tests:** an in-memory fake persistence covers save, reopen-restores, failed-save callback, and skipping invalid stored rows.

Commit: one commit per item, for example `Log unexpected control errors instead of masking them`.

### P0-14 Documentation and SOP

Done in this commit:

- `agents.md` (SOP)
- `docs/architecture/{target,anti-patterns}.md`
- this plan
- decisions C94–C100 and Q54–Q55
- ownership requirements
- skill banners and rewrites


### P0-15 Fast default test selection

Why: the default gate takes about 23 minutes, and about 77% of that is legacy e2e cases waiting on real 120-second expiry and 30-second deadline timers. The owner decided that the default run excludes timing-bound tests and that test files run in parallel (C107).

Steps:

1. **Inventory.** From the per-case durations of the latest full run (P0-12's fresh-checkout `ci` log), list every test case that takes at least 5 seconds because it waits on real time: sleeps, expiry, deadlines, retry backoff or watchdogs. Put the list, with durations, in the commit body.
2. **Slow tier.** Add the tier `slow` (suffix `.slow.test.`).
   - Move each listed case, unchanged (same name, assertions and timeouts), into `<name>.slow.test.ts` next to its original file.
   - Move the shared fixtures and helpers that the moved cases need into one support module next to them (for example `legacy/tests/integration/support/observed-work-path.ts`), imported by both files, with nothing duplicated.
   - Frozen legacy and Messenger tests may be edited for this move only.
3. **Selection.**
   - `bun run test` is unit, db and e2e, the default selection (no `slow`, `scenario` or `live`).
   - `bun run test:slow` runs the slow tier.
   - `bun run test:all` is the default selection plus `slow`.
   - `bun run ci` runs the default selection.
4. **Parallel files.** `scripts/test.ts` runs the selected files across N worker processes, each `bun --no-env-file test <files…>`.
   - N defaults to `max(1, floor(availableParallelism() / 3))`, and `TEST_WORKERS` overrides it. Chosen from 3 consecutive green default runs at 4 workers on a 12-way host (103.583, 104.848 and 103.992 seconds); 11 workers caused CPU-contention timeouts, and 8 and 6 workers also failed unchanged deadlines.
   - This is file-level only: cases inside a file stay serial.
   - Cases that spawn a whole CLI subprocess set an explicit 30 s timeout; semantic deadlines are never changed.
   - Fix cross-file conflicts you find: bind to port 0 instead of a closed `freePort()`, and use per-file temporary roots.
   - A file that truly must run alone is listed in `tests/exclusive.json` with a one-line reason, and runs after the parallel batch. It is never serialised silently.
   - The runner prints per-file and total pass counts, and exits non-zero if any worker fails.
5. **Gate rules** (agents.md §2 step 7 and §3). Superseded by C108 on 2026-10-11: `test:slow` no longer runs at phase exits or cutover, only for changes to legacy timing, expiry, recovery or deadline behaviour, and then only the affected files. The original C107 text follows for the record. The per-card gate is `bun run ci` (default selection). `bun run test:slow` is also required:
   - (a) at every phase exit
   - (b) at P3-08
   - (c) for any card that changes files under `legacy/`, `packages/client/messenger/src/data/ingest.ts`, `packages/client/messenger/src/connectors/`, `packages/client/messenger/modules/connector-runtime/`, or `packages/common/contracts/{ingest,connector,context,observed-work,terminal-binding}.ts`

   Guard check 4 accepts the `slow` tier.
6. **Proof.**
   - (a) The serial baseline is P0-12's fresh-checkout run: record its per-tier counts and case names.
   - (b) After the split, the default selection and the slow tier together have exactly the baseline's case names and pass counts. Count outer footers separately from nested child footers. New runner tests are reported separately as additions.
   - (c) Run the parallel default selection three times, recording pass counts, wall time and that no `telephone-computer-*` entries are left in the temporary root.
   - (d) Run the slow tier green and record its wall time.

7. **Lifetime.** The slow tier is temporary. On 2026-10-11 every slow case came from legacy tests (including `observed-work-path`, `authenticated-staging`, `ingest-preparation` and `ingest-source-links`) plus one old Messenger view test, which M2e replaces. The step 1 rule decides the inventory; this list is descriptive. New v2 tests use injected clocks and short leases (agents.md §2 step 6), so they do not belong in it. P3-08 deletes the slow files with `legacy/`. If the tier is then empty, P3-08 also removes `test:slow`, the tier and C107's gate rule. Any slow test that remains must justify its real-time wait in its file header.

Acceptance:

- `bun run ci` exits 0, and its wall time is recorded in the ledger.
- `bun run test:slow` exits 0.
- Case-name parity with the baseline is shown.

Commit: `Split slow tests and run test files in parallel`

---

## Phase 1: control plane v2

Exit:

- Two `packages/server/api` replicas against one control DB pass the P1-11 scenario, including a replica killed mid-request.
- The fleet migrator upgrades 1,000 local tenant DBs with bounded concurrency and resumes after being killed.
- The `generate_suggestion` eval baseline is recorded.

Rules for every Phase 1 card:

- Tests go under `tests/`, mirroring the package's path under `packages/` (target §2), with tier suffixes. Before P1-00 lands, that is `tests/<package or app>/`. Database tests use one file per test under `testTmpRoot()`.
- Pin new dependencies to the exact versions the card names. Any other new dependency needs the owner.
- A card may extend the `prefer-readonly-parameter-types` allowlist (P0-08) only with the handles it names.
- Time-based limits (lease length, backoff, sweep tick, TTLs) and the clock are parameters with `limits.ts` defaults, so tests pass short values and a manual clock. Test entrypoints that compose an app with fakes live in `tests/support/` (for example `api-harness.ts`), never in `packages/server/`.
- Realistic-volume runs go in the `scenario` tier; their `e2e` counterparts use small volumes so `bun run ci` stays fast.
- Finish with the card's acceptance commands and `bun run ci`, both green.

### P1-00 Workspace layout and naming (C113)

Target §2 describes the layout, and this card moves the tree to it. The move is mechanical: no behaviour changes, and no check gets weaker. Run it as soon as no other card has uncommitted work.

**Mapping.** Apply it to code, configuration, tests and the docs listed in step 8.

| From | To |
| --- | --- |
| `packages/contracts/src/…` | `packages/common/contracts/…` |
| `@telephone/contracts/<sub>` | `@common/contracts/<sub>` |
| `packages/<m>/src/…`, for each other library package that exists when the card starts (today `platform`, `control-db`, `jobs`) | `packages/server/common/<m>/…` |
| `@telephone/<m>/<sub>`, for the same packages | `@server/common/<m>/<sub>` |
| `apps/api/…` | `packages/server/api/…` |
| `@telephone/api/<sub>` | `@server/api/<sub>` |
| `apps/<app>` in card text (`ingest-worker`, `notification-relay`) | `packages/server/<app>` |
| `packages/<m>` in card text, for library packages not yet created (`tenant-db`, `llm`, `memory`, `suggest`) | `packages/server/common/<m>` |
| repository-root `messenger/…` | `packages/client/messenger/…` |
| `@telephone/messenger` | `@client/messenger` |
| `@telephone/legacy-<x>` | `legacy-<x>` |
| `tests/contracts/` | `tests/common/contracts/` |
| `tests/<m>/`, for `platform`, `control-db` and `jobs` | `tests/server/common/<m>/` |
| `tests/api/` | `tests/server/api/` |
| `tests/messenger/` | `tests/client/messenger/` |
| `tests/ios-ui/` | `tests/client/messenger/ios-ui/` |
| `telephone/wr-must-write` | `telephone.computer/wr-must-write` |
| `TELEPHONE_<X>` environment variables, for example `TELEPHONE_TEST_WORKERS` | `<X>`, for example `TEST_WORKERS` |







Steps:

1. **Moves.**
   - Use `git mv`, so history follows the files.
   - Move the messenger's ignored, regenerable directories with it rather than deleting them: `node_modules`, `.expo`, `ios`, `android`, and the connector runtime's build outputs and xcframework.
   - If anything else would be left under an old path, ask before removing it.
   - `tests/scripts/`, `tests/lint/` and `tests/support/` stay where they are. So do `tests/fixtures/`, `tests/exclusive.json` and `tests/quarantine.json`, except that a fixture only one area uses moves with that area's tests.
2. **Library packages.**
   - `packages/common/contracts/package.json` is named `@common/contracts`, and `packages/server/common/package.json` is named `@server/common`.
   - Both are `private: true` and `type: "module"`.
   - `@server/common`'s dependencies are the union of its merged packages' dependencies, at the same exact versions.
   - `@server/common`'s `exports` keeps exactly each module's current public subpaths, prefixed with the module name. For example, `./platform/logger` maps to `./platform/logger.ts`. No `./*`.
   - `@common/contracts` keeps its own dependencies and its current exports, re-rooted without `src/` (`./*` maps to `./*.ts`).
3. **Names and imports.**
   - Rename the apps to `@server/api` and `@client/messenger`, and the legacy packages to `legacy-<x>`.
   - Set root `workspaces` to `["packages/*/*", "legacy/packages/*"]`.
   - Each consumer declares the packages it imports as `workspace:*`; root tests declare the ones they import.
   - Rewrite imports with the mapping. That includes `legacy/`, which this card may edit for these renames only.
   - Modules inside `@server/common` import each other through `@server/common/<module>/<sub>` (package self-reference). First prove with a named-case map that these all resolve it: Bun, both `tsc` projects, ESLint and Knip (Metro never loads server code; its evidence is the messenger bundle in Acceptance). If any of them does not, ask before choosing another form.
4. **Guard.**
   - The layering check ranks modules as target §2 does, across both library packages. It keeps the `notification-relay` restriction.
   - Add two rules: `@client/messenger` imports only `@common/*`, and no package imports an app.
   - Port the guard unit tests and keep every other check.
   - **Rename accounting for the ratchets.**
     - `loadGuardSnapshot` records git's detected renames between the ratchet base and the current tree (`git diff -M --name-status -z <base>`) as a base-path → current-path map.
     - `checkRatchet` and `checkResponseAssertions` map each base entry through that map before comparing. An entry is allowed only if it is in the base list or is the detected rename target of a base entry, and counts still cannot grow.
     - Use no hard-coded path prefixes and no environment flags.
     - Unit tests show that a renamed listed file passes, while an added entry, a grown count and an unlisted file renamed onto a listed path all fail.
   - Add failing fixtures for:
     - a rightward module import
     - a messenger import of `@server/common`
     - an app-to-app import
5. **Configuration.** Update root `package.json` scripts, `tsconfig*.json`, `eslint.config.mjs` (globs and plugin namespace), `knip.jsonc` (workspaces and ignore paths), `.gitignore`, `.prettierignore`, `.dockerignore` and `.github/workflows/ci.yml`. Also update `scripts/test-selection.ts`, the Go test paths, `build-mobile.sh` and the iOS UI test project.
   - The tooling files `tooling/legacy-files.json`, `tooling/response-assert-baseline.json`, `tests/quarantine.json` and `tests/exclusive.json` get path changes only. Their entries and counts stay the same.
   - This card authorizes those path and name edits in the lint config, the guard and the tooling files, and nothing else in them.
6. **Environment variables.** Drop the `TELEPHONE_` prefix from the test and tooling variables: `TEST_WORKERS`, `TEST_TMP`, `LIVE_TESTS`, `GO_BIN`, `RATCHET_BASE`, and the canaries in the env tests.
7. **Naming.**
   - Rename every other bare-"telephone" identifier outside `legacy/` per C113. For example, `TelephoneUITests` becomes `MessengerUITests`.
   - The connector runtime's Android namespace and its persisted on-device identifiers move in M1, not here.
   - **Keep every persisted or wire identifier unchanged.** That means names stored on devices or servers, and digest or protocol domains. Renaming one changes data or protocol identity, which this card must not do. Known cases, and the card that renames each:
     - the local DB file `telephone-local.db`: M2a, by migration
     - the upload-window digest domain `telephone.local-upload-window.v1`: M3
     - the terminal-binding domains `telephone.terminal-{lookup,binding,members}.lp1`, in Go, TS, the fixture and tests: P3-08
     
     If you find another such identifier, keep it too, add it to the exceptions, and list it in the ledger evidence.
   - The Go module path is already `telephone.computer/...`.
8. **Docs.**
   - Apply the mapping to `agents.md`, `docs/architecture/*.md`, plan064 card text and file lists, and `.agents/skills/**`. Leave target §2 as is, except for deleting its "Applied by P1-00" note.
   - Update exactly two requirement path references: `docs/requirements/messenger.md:9` maps `messenger/` to `packages/client/messenger/`, and `docs/requirements/context-tools.md:9` maps `packages/contracts/src/context.ts` to `packages/common/contracts/context.ts`. Leave both sentences otherwise unchanged, including the superseded `packages/context` proposal (orchestrator answer `20261011T135859Z-P1-00.md`).
   - Fix bare "telephone" prose naming the product in those files.
   - Leave dated records unchanged: `docs/research/`, ledger history, `decisions.md` and older plans.
   - Change no task status except this card's.
9. **Reinstall.**
   - Run `bun install`; changes to `bun.lock` are expected.
   - If the moved native projects no longer build, regenerate them with `bunx expo prebuild`. Ask before using `--clean` if a non-generated change would be lost.

Acceptance:

- **No old names.** These searches find nothing outside the exceptions listed below:
  - `@telephone/|TELEPHONE_`
  - path references to `apps/`, root `messenger/`, or the old `packages/<m>` and `tests/<m>` paths
  - bare "telephone"

  Exceptions:
  - **Dated records:** `docs/research/**`, `docs/plans/ledger.md`, `docs/requirements/decisions.md`, and every `docs/plans/NNN-*.md` except plan064.
  - **Plan064's own literals:** every line inside the P1-00 card: its mapping, steps (including the `TelephoneUITests` example and the "Fix bare telephone prose" instruction) and acceptance; the lines in M1, M2a, M3 and P3-08 that name the identifiers those cards rename.
  - **M1's identifiers** in the connector runtime: `com.telephone.connectors`, `com.telephone:connector-runtime-go`, `telephone.local` and the `telephone-<network>` bridge ids.
  - **The persisted and wire identifiers kept under step 7:** `telephone-local.db`, `telephone.local-upload-window.v1`, `telephone.terminal-{lookup,binding,members}.lp1`, `telephone.unknown.lp1` in negative protocol tests, and `telephone.continuation-execution.v1`; `telephone.local` in source event IDs, `telephone-history-fixture` as a stored bridge ID, and `Telephone Computer` as WhatsApp registration metadata. Their code, fixtures and test expectations keep the same values (orchestrator answer `20261011T125703Z-P1-00.md`).
  - **Legacy naming:** the bare-name search excludes `legacy/**`, because step 7 renames identifiers only outside it. Package, environment and path searches still include `legacy/**`.
  - **Historical legacy temporary-path literals:** P0-01's `/private/tmp/telephone-go-toolchain/go/bin/go` baseline and P0-03's `telephone-staging-wss-*` and `telephone-context-responder-*` examples describe pre-existing legacy values.
  - **Target §2's naming description:** its quoted old product name remains as the C113 explanation; step 8 preserves that section. Valid `telephone.computer`, `telephone-computer` and `computer.telephone.*` forms are not old names.
  - **Target §2's tree entry:** the exact `    messenger/             @client/messenger` line at `docs/architecture/target.md:37` is valid layout under `client/`, not an old root path.
  - **Superseded mechanism proposal:** only the `packages/context` proposal on `docs/requirements/context-tools.md:9` remains unchanged; it is not one of the moved paths.
  - **Legacy scratch-path example:** `.env.example:77` remains exactly `INGEST_SCRATCH_DIRECTORY=/tmp/telephone-ingest`, a preserved legacy worker runtime path; P1-13 marks the key as legacy and P3-08 deletes it (orchestrator answer `20261011T140813Z-P1-00.md`).

  Write whole-file exceptions as `git grep` pathspec exclusions. A pathspec cannot exclude part of a file, so filter the P1-00 card's line range and the specific excepted lines after `git grep`. Record the filter, the exact commands and the empty results in the ledger. Audit excluded locations for stray package, environment or bare-name issues and list the permitted hits in the evidence.
- **Ratchets:** applying the mapping to HEAD's `tooling/legacy-files.json` and `tooling/response-assert-baseline.json` gives exactly the new files, entry for entry and count for count.
- **Slow tier:** not run. Under C108, a path-and-name move leaves legacy timing, expiry, recovery and deadline behaviour unchanged.
- **Layout:**
  - `packages/` and `tests/` match target §2.
  - `git log --follow` on a moved file shows its history.
  - The new guard fixtures fail as intended.
- **Gate:** `bun run ci` passes, including the Go tests from their new path.
- **Metro:** `expo export` for iOS and Android bundles `packages/client/messenger` with a fresh cache.
- **Simulator:** an iOS Simulator debug build of `packages/client/messenger` compiles and launches; this is simulator evidence.
- **Android:** `./gradlew assembleDebug` passes, or, if no Android SDK is installed, record "not run: no Android SDK".







Commits:
- `Move the source tree into packages/common, server and client`
- optionally, `Update documentation paths for the workspace layout`

### P1-00b Rename new-code wire identifiers (C113)

P1-00 kept every persisted or wire identifier. Two of them belong to new code that nothing deployed or persisted uses yet, so renaming them now is free:

| Identifier | Where | Today | New value |
| --- | --- | --- | --- |
| `APP_VERSION_HEADER` | `packages/common/contracts/http/app-version.ts` | `x-telephone-app-version`; read only by the API middleware and its tests (the app starts sending it in M2a) | `x-telephone-computer-app-version` |
| job capability domain | `packages/server/common/jobs/capability.ts` | `telephone.job.v1`; no consumer until P2-01 | `telephone.computer.job.v1` |

Steps:

1. Change both values. Update the tests that assert them, and any contract snapshot that contains the header.
2. Remove both from the P1-00 acceptance exception list in this plan.

Acceptance:

- `git grep -nE 'x-telephone-app-version|telephone\.job\.v1'` finds only dated records, the completed P0-05 header instruction, and this card's own old-value table cells and search expression. Audit those exact plan lines; no old value may remain in source/tests or P1-00's exception list.
- `bun run ci`

Commit: `Rename the app version header and job capability domain`

### P1-01 `packages/server/api` skeleton

Files: `packages/server/api/{package.json,src/{main.ts,app.ts,env.ts,middleware/*.ts,routes/health.ts}}`, `packages/server/common/platform/{env,metrics,logger,deadline}.ts`, `packages/common/contracts/http/errors.ts`.

Steps:

1. Create `@server/api` with `hono@4.13.13`, `arktype@2.2.5`, `@server/common` and `@common/contracts`. Allowlist the `hono` handles `Context` and `Next`.
2. Add `platform/env`: `loadEnv(schema, source = process.env)` returns the parsed `Env`, or throws `AppError` code `env_invalid` naming the bad keys but never their values.
3. Add `platform/metrics`: `createRegistry()` with counters, gauges and fixed-bucket histograms. Label names come from `LOG_FIELD_NAMES`. `render()` returns Prometheus text.
4. `src/env.ts`: `PORT`, `PRIVATE_PORT`, `PRIVATE_HOST` (default `127.0.0.1`; `fly-local-6pn` on Fly), `MIN_APP_VERSION`, `BODY_LIMIT_BYTES` (default 1 MiB) and `SHUTDOWN_GRACE_MS`. Add each key to `.env.example`.
5. `src/app.ts` builds two Hono apps:
   - **public:** `/health` now; `/api/auth/*` and `/v2/*` later.
   - **private:** `/ready` and `/metrics` now; `/internal/*` later.

   Both use the target §7 middleware in order:
   1. request id (keeps a valid incoming `x-request-id`)
   2. access log (`http.request` with `method`, `route`, `status`, `durationMs`)
   3. body limit (413)
   4. app version: 426 with an `UpgradeRequired` body on `/v2/*` when `APP_VERSION_HEADER` is missing or below `MIN_APP_VERSION`
   5. `app.onError`: log `http.unhandled_error` with `errorFields(error)` and `requestId`, then return 500 `{ kind: "internal_error", requestId }`

   `ActorContext` arrives in P1-03.

6. `/ready` runs the readiness checks given to `createApp`, each through `runWithDeadline` with a 1-second deadline, and answers 503 naming any failing check. P1-02 adds the control-DB check.
7. `src/server.ts` exports `startServers(app, env)`, which starts both listeners with `Bun.serve` and logs `api.listening` with `port` for each (`PORT=0` picks an ephemeral port). `src/main.ts` loads the env and calls it. On SIGTERM it stops accepting, waits up to `SHUTDOWN_GRACE_MS` for in-flight requests (with `AbortSignal.timeout`, not a timer), and exits 0.
8. Do not add Sentry (Q56). Logging stays logger-only until the owner approves it.

Acceptance:

- `bun test tests/server/api tests/server/common/platform` passes, covering:
  - `/health` 200
  - `/ready` 200 with passing checks; 503 naming a failing or timed-out check
  - 426 with an `UpgradeRequired` body for a missing or old version on `/v2/*`
  - a throwing route returns 500 with the request id and logs exactly one `http.unhandled_error` line, with `errorClass` and no message text
  - 413 above the body limit; `/metrics` is absent from the public listener
- `tests/server/api/main.e2e.test.ts` spawns `main.ts` with `PORT=0`, reads the ports from the `api.listening` lines and calls both listeners.
- `tests/server/api/shutdown.e2e.test.ts` spawns `tests/support/api-harness.ts`, which calls `startServers` with an app whose readiness check is slow. It sends SIGTERM during a slow `/ready`, then asserts that the request completes and the process exits 0.

Commit: `Add the v2 API skeleton`

### P1-02 `packages/server/common/control-db` (Turso, C101)

Files: `packages/server/common/package.json`, `packages/server/common/control-db/{client.ts,schema.ts,migrate.ts,migrations/*.ts}`, `packages/server/common/platform/{ids,clock,sqlite,limits}.ts`, `packages/server/api/src/{main.ts,migrate.ts,env.ts}`.

Steps:

1. Add the `control-db` module to `@server/common` with:
   - `kysely@0.28.17`
   - `kysely-libsql@0.7.1`
   - `@libsql/client@0.15.14`, which keeps the plan043 patch
   - the existing `platform` module
   - `@common/contracts`

   Platform gains no new or database dependencies (ArkType stays).
2. Add three platform modules:
   - `platform/ids`: `uuidv7()`, time-ordered, built on `node:crypto`.
   - `platform/clock`: `Clock { now(): number }`, with a system clock and a manual test clock.
   - `platform/sqlite`: `isBusy(error)` and `writeWithRecovery(fn, { recover, signal })`.
     - `isBusy` matches structurally: code `SQLITE_BUSY`, or an MVCC `Busy`/`BusySnapshot`/"conflict" error.
     - `writeWithRecovery` runs on `platform/retry`: 8 attempts, 5–250 ms full jitter. It calls `recover()` before each retry and logs `sqlite.write_retry` with `attempt` and `code`.
     - Platform gains no new or database dependencies; `tenant-db` reuses this module in P1-05.
3. `openControlDb({ url, authToken?, busyTimeoutMs?, logger })` returns a `ControlDb` that owns the libSQL client and the Kysely instance. It exposes:
   - `db`: Kysely, for building queries and for reads
   - `run(query)`: one statement
   - `batch(queries)`: `client.batch(…, "write")`
   - `withWriteRetry(fn, signal)`
   - `close()`

   Every open of a `file:` URL applies `PRAGMA journal_mode = WAL`, `busy_timeout = <busyTimeoutMs, default 5000>` and `foreign_keys = ON`.

4. **Recovery:** for a `file:` client, `recover` closes and reopens the client and re-applies the PRAGMAs; for remote clients it does nothing.
   - **Why:** in the pinned native binding a failed statement is never reset, so it poisons later COMMITs ([causal audit](../research/2026-10-01T00-45-41.libsql-failed-begin-causal-audit.md); [upstream issue 352](https://github.com/tursodatabase/libsql-client-ts/issues/352) is still open on 0.18.0).
   - **Scope:** the plan043 patch covers only `transaction()`, not `batch()` or `execute()`. C89 permits close-then-reconnect for local file libSQL.
5. Query modules never open interactive transactions (`db.transaction()`). A multi-statement write is one `batch`. The only exception is Better Auth's adapter (P1-03).
6. The baseline migration `0001-baseline.ts` creates every target §5.1 table, including `history_runs`, `replyable_targets`, `chat_progress`, `invalidated_memories` and the partial unique indexes on `jobs` (idempotency key among non-final jobs, one leased fencing job per chat, one queued `apply_outbox` per tenant). Where target §5.1 names a table without columns (`devices`, `source_accounts`, `chats`, `groups`, `entitlements`, `pilot_grants`), port the columns from `legacy/packages/storage/migrations/control/*.ts`, dropping reservation, ingest and publication columns:
   - **Ids and times:** Better Auth tables are copied exactly from `legacy/packages/storage/migrations/control/003-better-auth.ts`, keeping legacy types and Better Auth ids. User references keep Better Auth ids; newly allocated ids are TEXT UUIDv7. All non-auth times are INTEGER epoch milliseconds.
   - **Shapes:** enum and table shapes per 20261011T084358Z; table mappings and the `group_members` shape per 20261011T085119Z.
   - **Constraints:** a CHECK on every enum column, and `json_valid()` on JSON columns.
   - **Indexes:**
     - `jobs(priority, created_at)` where `state = 'queued'`
     - `jobs(lease_expires_at)` where `state = 'leased'`
     - the §5.1 `suggestion_dependencies` indexes
   - **Not allowed:** triggers and AUTOINCREMENT.
7. `migrate.ts` runs Kysely's `Migrator` with a static provider list over `control_migrations`. The entrypoint is `packages/server/api/src/migrate.ts`, which later becomes the Fly `release_command`. Add `src/migrate.ts` to Knip's `packages/server/api` entries. Migrations run in a transaction through a control-db adapter that reports `supportsTransactionalDdl = true` (Kysely's SQLite adapter reports false).
8. Wire `packages/server/api`:
   - `main.ts` opens the control DB and registers a `control_db` readiness check (`SELECT 1`).
   - Add `CONTROL_DB_URL` and `CONTROL_DB_AUTH_TOKEN` to `Env` and `.env.example`.

Acceptance:

- `bun test tests/server/common/control-db tests/server/common/platform` passes, covering:
  - The baseline applies to an empty file, and a second migrate run is a no-op.
  - Each CHECK constraint rejects a bad row.
  - `uuidv7()` values sort by creation time.
- `write-retry.db.test.ts` checks the recovery path:
  1. Client A holds `BEGIN IMMEDIATE`. A `ControlDb` with `busyTimeoutMs: 0` runs a `batch`, which hits BUSY and recovers.
  2. A commits. The retry succeeds, and a later `batch` on the same `ControlDb` commits, so no COMMIT is poisoned.
- `write-retry.e2e.test.ts`: 10 processes each run 200 `batch` writes against one file, half to one shared counter and half to their own rows. The counter ends at 1,000, every own row exists exactly once, and no process fails.
- `bun packages/server/api/src/migrate.ts` exits 0 against a fresh file, and `/ready` reports `control_db`.

Commit: `Add the control database package`

### P1-02b Turso MVCC spike: local leg

The remote leg is P1-02c. The go/no-go is recorded after both.

Steps:

1. **Local leg:**
   - Write a Kysely dialect over `@tursodatabase/database@0.8.2`. It sets `PRAGMA journal_mode = 'mvcc'` and starts application `batch` writes and Kysely transactions with `BEGIN CONCURRENT`; migrations run in an explicit exclusive mode (`BEGIN`), because MVCC DDL requires an exclusive transaction; Better Auth needs the transactions. Adapter, compiler and introspector come from Kysely's SQLite pieces. C101's MVCC direction approves this custom dialect. The MVCC dialect keeps the same transactional-DDL override.
   - Allowlist that package's database and connection handles.
2. On the local engine, run the P1-02 baseline and the P1-02, P1-07 and P1-08 concurrency suites. Record whether each feature we use works under MVCC: `RETURNING`, partial and unique indexes, CHECK constraints and `UPDATE … WHERE id = (SELECT …)`.
3. Measure claims per second and the conflict rate at 4, 16 and 64 writers, comparing libSQL file with Turso MVCC local.
4. Write a dated research note with the local results and a recommendation.

Commit: `Evaluate Turso MVCC locally for the control database`

### P1-02c Turso MVCC spike: remote leg and adoption gate

The owner enabled concurrent writes in the Turso dashboard (C109).

Steps:

1. Create two temporary free databases in the existing free group (C71/C80): one `tursodb` candidate and one libSQL baseline. Reset only their owned application schemas between cases, after closing every stage client.
2. Run the P1-02b suites over `@tursodatabase/serverless@1.4.1`, and measure as in P1-02b, adding libSQL remote and Turso MVCC remote.
3. Delete both owned databases in `finally`, then verify both are missing.
4. Extend the research note, then ask the owner to record the go/no-go as a decision.
   - **Go:** `openControlDb` picks the driver from the URL in one place, and the suites run on both drivers in CI.
   - **No-go:** stay on libSQL, and check again when Turso marks MVCC production-ready.

Commit: `Evaluate Turso MVCC remotely for the control database`

### P1-03 Auth

Files: `packages/server/api/src/{auth/*.ts,mail/smtp.ts,jobs/send-email.ts,routes/me.ts}`, `packages/common/contracts/http/{me,errors}.ts`.

Steps:

1. Mount Better Auth with `better-auth@1.7.6`, `@better-auth/kysely-adapter@1.7.6` and `@better-auth/expo@1.7.6` (the legacy pins) at `/api/auth/*` on the public listener. Use `ControlDb.db` with `type: "sqlite"` and `transaction: true`.
   - Port the configuration from `legacy/packages/control/src/auth.ts`:
     - email and password
     - verification required, sent on sign-up and on sign-in
     - sessions revoked on password reset
     - trusted origin `telephone-computer://`
   - Legacy has no phone sign-in, and none is added.
2. **Email:** Better Auth's send callbacks enqueue a `send_email` control job and return.
   - **Payload:** `{ template: "verify_email" | "reset_password", to, url }`.
   - **Handler:** sends through the SMTP sender ported from `legacy/packages/control/src/email.ts` (`nodemailer@10.0.12`, the legacy pin), with a 30-second deadline. Inject the mail transport as a parameter.
   - **Cleanup:** when the job reaches a final state, its payload is cleared to `{}`, because the link is a credential.
   - **Config:** SMTP keys go into `Env`.
3. **`ActorContext` middleware:** resolves the session once per request into `{ userId, sessionId }`. A `/v2/*` request without a session gets 401 `{ kind: "unauthenticated" }`.
4. Add `GET /v2/me`, which returns `{ userId, email, emailVerified }`.

Acceptance: `tests/server/api/auth.e2e.test.ts` spawns the API with a capturing mail transport and covers:

- **Happy path:**
  1. sign-up creates exactly one `send_email` job, and its mail is captured
  2. the verification link verifies the account
  3. sign-in, then `/v2/me` returns 200
  4. sign-out, then `/v2/me` returns 401
- **Reset:** a password reset revokes existing sessions.
- **Failing transport:** the job retries with backoff, ends `failed_final` at `max_attempts`, and logs each failure. No job is lost, and the payload is cleared.

Commit: `Add authentication on the control database`

### P1-04 Groups, assignments, selection

Files: `packages/server/common/control-db/queries/{groups,assignments}.ts`, `packages/server/api/src/routes/groups.ts`, `packages/common/contracts/http/groups.ts`.

Steps:

1. Port the rules from `legacy/packages/control/src/{groups,assignments}.ts` into query modules that rely on unique constraints and CAS updates. There is no process-wide queue or lock (AP-01); conflicting writes go through `withWriteRetry`.
2. Routes under `/v2/groups`:
   - list and create groups
   - invite, join, leave and remove members, with roles owner, admin and member
   - assign and unassign chats
   - Select All, and explicit selection
3. Rules:
   - **All Chats** is local only and has no server row (C46).
   - **Paid groups** are always created new (C46).
   - **Select All** includes future chats (C44). Deselecting a chat after Select All switches the group to an explicit list without that chat (C55).
   - **Cache effects:** assignment removal deletes that group's `suggestion_cache` rows whose dependencies match (owner, chat) and increments `groups.access_epoch`, in the same `batch` (target §5.5). Membership and entitlement changes also increment `groups.access_epoch` in the same `batch`.

Acceptance:

- One db-tier test per rule above.
- `tests/server/api/groups.e2e.test.ts`:
  - create a 50-member group through the API
  - 5 processes make 200 concurrent assign and unassign calls
  - each chat ends in the state of its last acknowledged write, `access_epoch` counts every membership change, and no stale cache row survives an unassignment

Commit: `Add groups and chat assignments`

### P1-05 `packages/server/common/tenant-db`

Files: `packages/server/common/package.json`, `packages/server/common/tenant-db/{pool.ts,provider.ts,schema.ts,migrate.ts,migrations/*.ts}`, `packages/server/api/src/{jobs/migrate-tenant.ts,schedulers/fleet-migrator.ts}`.

Steps:

1. **Baseline:** a squashed migration for the target §5.2 tables.
   - Port the calendar CHECK constraints and the immutable-memory rules from `legacy/packages/storage/migrations/tenant/001–016`, but not the ingest bookkeeping.
   - Include `commit_guard` and its `BEFORE INSERT` trigger. Tenant DBs stay on libSQL, where triggers are allowed.
   - `schema_migrations` records `version` and `min_supported`.
2. **Provider:** `TenantDbProvider.resolve(tenantId, access: "read" | "write")` returns `{ url, authToken?, expiresAt }`. The file provider (`file:<root>/<tenantId>.db`) serves tests and local development. The Turso provider lands in P1-06.
3. **`TenantPool`:**
   - an LRU of clients keyed by (tenant, access), 256 by default
   - renews the token 60 seconds before `expiresAt`
   - checks the §5.3 compatibility rule once per (database, version) when a client opens, otherwise returning `{ kind: "schema_unsupported" }`
   - closes evicted clients
   - writes go through `platform/sqlite` with the same file-client recovery as P1-02
4. **Fleet migrator:**
   - `migrate_tenant` is a control job, idempotent on (tenant, target version).
   - The `fleet-migrator` scheduler enqueues a canary of 1% of out-of-date tenants (at least one). The rest are enqueued only after every canary job succeeds.
   - `FLEET_MIGRATION_CONCURRENCY` (default 8, in `limits.ts` with a rationale) caps concurrent `migrate_tenant` leases.
   - After a tenant migrates, a CAS on `tenants.schema_version` records it.
   - Migration lists are injected, so tests supply their own N−1 and N lists without adding test code to the package (AP-09). The e2e test runs the API through `tests/support/api-harness.ts` with those lists and `TENANT_DB_FILE_ROOT` (a new `Env` key for the file provider).

Acceptance:

- **db tier:**
  - calendar CHECKs and immutable-memory rules reject bad writes
  - `commit_guard` rejects a wrong generation and rolls back the whole batch
  - a reader at version N−1 works against a database at N
  - the pool reopens a client after token expiry and evicts at capacity
- **`tests/server/common/tenant-db/fleet-migrator.scenario.test.ts`** (a 20-tenant version runs in `e2e`):
  1. 1,000 file-backed tenants start at N−1.
  2. Kill the API with `kill -9` mid-run, then restart it.
  3. Every tenant ends at version N, migrated exactly once according to its receipt.
  4. The canary ran first, and no more than 8 migrations were ever leased at once.

Commit: `Add the tenant database package and fleet migrator`

### P1-06 Provisioning as a job

Files: `packages/server/common/tenant-db/turso-provider.ts`, `packages/server/api/src/jobs/provision-tenant.ts`, `packages/server/api/src/adapters/turso-platform.ts`.

Steps:

1. Port `legacy/packages/control/src/{provisioning,provision-tenant,turso,tenants}.ts` onto `packages/server/common/jobs`:
   - `provision_tenant` is a control job that keeps per-step provider receipts in `jobs.progress`.
   - A retry resumes at the first step without a receipt.
2. `turso-provider.ts` takes an injected `TursoPlatform` interface: create a database in the configured group, mint read-only and full-access tokens with expiry, delete a database. Its implementation is `packages/server/api/src/adapters/turso-platform.ts`, and `packages/server/api/src/main.ts` injects it. Add the AP-19 lint rule: importing that adapter anywhere except `main.ts` fails, with a fixture proving it fires.
3. Creating or joining a paid group enqueues provisioning for each member tenant that has no database.

Acceptance:

- `tests/server/api/provisioning.e2e.test.ts` runs against a fake Platform API server (`Bun.serve`) that fails once at each step in turn. Every run ends with exactly one database per tenant and no orphaned database.
- `tests/server/common/tenant-db/turso-provider.live.test.ts` creates, opens and deletes one real database in the free group (C71/C80), using `TURSO_ORGANIZATION`, `TURSO_GROUP` and `TURSO_GROUP_API_TOKEN` from `.env`. It runs only through `bun run test:live`.

Commit: `Provision tenant databases through jobs`

### P1-07 `packages/server/common/jobs`

Files: `packages/server/common/package.json`, `packages/server/common/jobs/{lifecycle.ts,kinds.ts,capability.ts}`, `packages/server/common/control-db/queries/jobs.ts`, `packages/server/api/src/{limits.ts,schedulers/{control-jobs,reaper}.ts}`, `packages/server/common/control-db/migrations/0002-job-lease-guard.ts`, `packages/common/contracts/primitives.ts`.

Steps:

1. Lifecycle, with every write through `withWriteRetry`. Handles (`ControlDb`, ArkType `Type`, `Clock`) are separate unwrapped parameters; the kind registry is a `ReadonlyMap`; plain data is `r<…>` (20261011T101037Z). Genuine handle declarations are listed as (file, name) exemptions from the P0-08 collision ban (20261011T101900Z):

   | Call                                                                  | Behaviour                                                                                                                                                              | Results                                                            |
   | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
   | `enqueue`                                                             | `capacity_exhausted` when the queued count passes `maxQueuedJobs` (a parameter; target §4.5)                                                                           | `enqueued`, `duplicate` with the existing id, `capacity_exhausted` |
   | `claim({ kinds, owner, leaseMs })`                                    | control jobs: the one-statement claim from target §5.1                                                                                                                 | a job, or `null`                                                   |
   | `claimById({ jobId, machineId, leaseMs })`                            | worker jobs: claims the job assigned to that machine (target §5.1); a second leased fencing job for the same chat violates the partial unique index and returns `busy` | the job with its lease generation, `busy`, or `not_claimable`      |
   | `heartbeat({ jobId, owner, leaseGeneration, leaseMs })`               | extends the lease. Answers `yield` to a `history` job when a queued `window` job for the same chat exists (target §4.4)                                                | `ok`, `yield`, `lost`                                              |
   | `checkpoint({ jobId, owner, leaseGeneration, progress, effects })`    | CAS, then writes `progress` in one `batch` with the caller's effect statements                                                                                         | `ok`, `lost`                                                       |
   | `complete({ jobId, owner, leaseGeneration, resultSummary, effects })` | CAS on owner and lease generation, in one `batch` with the caller's effect statements                                                                                  | `ok`, `lost`                                                       |
   | `fail({ jobId, owner, leaseGeneration, retryable, errorCode })`       | requeues with a full-jitter `run_after` (5 s base, 10 min cap), or `failed_final` at `max_attempts`                                                                    | `ok`, `lost`                                                       |
   | `release({ jobId, owner, leaseGeneration, retryAfterMs })`            | requeues without counting an attempt, for failures outside the job (for example a tenant DB that is unreachable at claim)                                              | `ok`, `lost`                                                       |
   | `reap(now)`                                                           | requeues expired leases; each counts as a failed attempt                                                                                                               | —                                                                  |

Checkpoint, complete, fail and heartbeat batches start with the `job_lease_guards` guard insert (migration 0002) and end by deleting it; the guard CHECK aborts lost leases before caller effects (20261011T092903Z).

2. `kinds.ts`, the kind registry. Each kind declares:
   - its class (target §3)
   - a content-free ArkType payload schema
   - `max_attempts` and lease length

   **Control kinds:** `send_email`, `provision_tenant`, `migrate_tenant`, `apply_outbox`, `source_delete`, `embed_backfill`. **Worker kinds:** `window`, `history`, `source_change`, `suggest`, `refine`; their handlers arrive in Phases 2–3. Chat keys are `ChatKey` digests; source ids and revisions reuse `OpaqueId`; history payloads reference `history_run_windows` by range (20261011T093350Z).

3. **Capability tokens:** an HMAC over (job id, machine id, expiry), minted when the machine manager assigns the job (P2-01). Every worker call carries the capability plus the lease generation from `claimById`. Port the HMAC and timing-safe comparison from `legacy/packages/control/src/ingest-worker-credentials.ts`.
4. **Schedulers in `packages/server/api/src/schedulers/`:**
   - `control-jobs` runs control kinds inside the API replicas, up to `CONTROL_JOB_CONCURRENCY` at once. It claims right after a local enqueue (an event) and on every `JOB_SWEEP_MS` tick, which covers `run_after` retries and work left by other replicas.
   - `reaper` runs on the same tick.
   - Limits live in `packages/server/api/src/limits.ts` (target §12), each with a rationale, and are passed to `packages/server/common/jobs` as parameters.
5. **Metrics, by kind:** `jobs_queued`, `jobs_leased`, `job_queue_age_ms`, `job_lease_expired_total`.

Acceptance:

- `tests/server/common/jobs/*.db.test.ts` covers:
  - every transition, including each `lost` path, `yield` and `checkpoint`
  - `claimById` returns `busy` while another fencing job for the chat is leased
  - duplicates and `capacity_exhausted`
  - backoff and final failure
  - a tampered or expired capability is rejected
- `tests/server/common/jobs/claim.e2e.test.ts`: 10 processes claim and complete 2,000 jobs on one file.
  - Every job succeeds exactly once.
  - The per-claim log never shows two owners holding a valid lease on one job.
  - No claim exhausts the retry budget.
- `tests/server/common/jobs/reaper.e2e.test.ts`:
  1. Kill a claimer with `kill -9` mid-lease.
  2. After expiry, the reaper requeues the job and another claimer completes it.
  3. The old owner's `complete` returns `lost`.

Commit: `Add durable jobs and capability tokens`

### P1-08 Devices and upload locks

Files: `packages/server/common/control-db/queries/{devices,upload-locks}.ts`, `packages/server/api/src/routes/{devices,upload-locks}.ts`, `packages/common/contracts/http/{devices,upload-locks}.ts`.

Steps:

1. `POST /v2/devices` registers or refreshes the caller's device for the session. From then on, `ActorContext` carries `deviceId`.
2. The lock key is (tenant, chat key). It excludes the group and any device-local alias (`docs/requirements/devices-and-chat-leases.md`).
3. Operations:
   - **`acquire`:** grants a free or expired lock with `generation + 1`; otherwise returns `chat_upload_locked` with the holder's expiry.
   - **`renew` and `release`:** CAS on (device, generation), returning `ok` or `lost`.

   There is no steal: expiry is the only takeover.

4. Routes: `POST`, `PUT` (renew) and `DELETE` on `/v2/chats/{chatKey}/upload-lock`. `UPLOAD_LOCK_TTL_MS` goes in `limits.ts` with a rationale.

Acceptance:

- One db-tier test each for: grant, locked, takeover after expiry, `lost` on a stale renewal, and release.
- `tests/server/api/upload-locks.e2e.test.ts`:
  - 10 processes act as devices of one tenant and race for 20 chats over 30 seconds, renewing with random delays.
  - The granted intervals never overlap for one chat, and different chats are held in parallel.

Commit: `Add devices and per-chat upload locks`

### P1-09 `packages/server/common/llm`

Files: `packages/server/common/package.json`, `packages/server/common/llm/{prompts/*.md,gateway.ts,tasks.ts,costs.ts,openai.ts,embeddings.ts,transcription.ts,vision.ts}`.

Steps:

1. **Gateway:** implement the target §6.1 API.
   - The OpenAI adapter uses the Responses API with JSON-schema structured output over `fetch`, the only `fetch` in the package.
   - Port the request and response schemas and the strict output parsing from `legacy/packages/{memory,suggest}/src/openai-*.ts`, keeping one copy.
2. **Tasks and prompts:**
   - `tasks.ts` maps each task to its model, reasoning effort, output-token cap, timeout and prompt id. Reasoning tasks use `gpt-6-luna` (C81).
   - Prompts live in `prompts/<id>.md`. The revision is the first 12 hex characters of the file's SHA-256.
   - Port the legacy prompts as the starting revisions.
3. **Resilience:**
   - 429 and 5xx retry through `platform/retry`, honouring `Retry-After`.
   - Token buckets apply globally and per tenant.
   - The circuit breaker opens after 5 consecutive provider errors, for 30 seconds.
4. **Cost and usage:**
   - `costs.ts` prices input, output, reasoning and cached tokens per model, each with its source URL and date.
   - When usage is unknown, a valid output still returns `ok`, with `usage: { known: false, reservedCostMicros }` (P0-13 #8).
   - A funded request is never repeated automatically.
5. **Media:** copy and adapt embeddings, transcription and vision from `legacy/tests/integration/openai-*-synthetic.ts`; do not `git mv` them, because legacy tests import them. Names in `packages/` must not contain `synthetic` (P0-10). `embed` passes `dimensions: EMBEDDING_DIMS` (512).
6. **Tool loop:** `callStructured` accepts `tools` and an `onToolCall` callback and runs a bounded loop (at most the caller's call budget), as in target §6.1.
7. **Telemetry:** log `llm.call` with `task`, `model`, `durationMs`, `tokensIn`, `tokensOut`, `costMicros` and the failure kind.

Acceptance:

- `bun test tests/server/common/llm` uses a fake transport and covers:
  - every result kind
  - `Retry-After` handling
  - the breaker opening and closing
  - the unknown-usage path
  - a stable prompt revision
- `tests/server/common/llm/openai.live.test.ts` makes one real call per task. It runs only through `bun run test:live`.

Commit: `Add the LLM gateway`

### P1-10 `evals/`

Files: `evals/{datasets,graders,baselines}/…`, `evals/thresholds.json`, `scripts/eval.ts`, `packages/common/contracts/limits.ts`, `packages/server/common/llm/{tasks.ts,prompts/generate_suggestion.md}`.

Steps:

1. **Datasets:** `evals/datasets/<task>/<lang>.jsonl`, with at least 30 cases per language (en, zh, ms) for `extract_window` and for `generate_suggestion`.
   - All cases are synthetic.
   - They include code-switching, prompt injection, timezone and long-history cases.
2. **Graders:** deterministic graders check the schema, citation validity and calendar correctness. For suggestions they also check that there are `SUGGESTION_OPTIONS` options and that they are distinct after case and whitespace folding. An LLM-judge rubric scores each option and whether the set offers meaningfully different replies; reports give the best, the mean and the distinctness score.
3. **Command:** `bun run eval --task <id> [--prompt <rev>] [--model <id>]` reports score and cost. Runs are written to the ignored `evals/runs/`.
4. **Baseline:** create `packages/common/contracts/limits.ts` with `SUGGESTION_OPTIONS = 3` and its rationale (target §12). Port the legacy prompt (`reply-suggestion-v3`) and change it to return `SUGGESTION_OPTIONS` options in one call (C104). Run `generate_suggestion` once (paid; C92) and add a row to `docs/plans/usage.md`.
   - Commit `evals/baselines/generate_suggestion.json`. Each threshold is the larger of the baseline minus a stated tolerance and an absolute floor written in `evals/thresholds.json`, so a weak baseline cannot lower the bar.
   - The first `extract_window` prompt records its own baseline in P2-05.

Acceptance:

- Every grader is unit-tested against hand-made passing and failing cases.
- The baseline and thresholds files exist and include the cost.
- Evals stay out of `bun run ci`.

Commit: `Add the evaluation harness and suggestion baseline`

### P1-11 Two-replica e2e

Files: `tests/server/api/two-replicas.scenario.test.ts`, `tests/server/api/two-replicas.e2e.test.ts` (a small version), `tests/support/api-cluster.ts`.

Scenario:

- **Setup:** two API processes share one control DB file. The client alternates replicas on every request.
- **Load:**
  - 50 users sign up and verify through the captured mail
  - 10 groups of 5–50 members
  - 500 assignments, 200 control jobs and 50 contended lock acquisitions
- **Fault:** kill one replica with `kill -9` mid-request, then restart it.

Assertions:

- Every acknowledged write is present.
- Every job succeeds exactly once by the end of the run.
- No lock is ever held past its expiry.
- For every request that hit the dead replica, the driver reads the resulting state through the live replica: the operation happened fully or not at all, never partly. The driver then repeats only the operations that did not happen.

Acceptance: `bun run test:scenario` passes the scenario, with seeded kill points, in under 3 minutes.

Commit: `Prove two API replicas share no in-memory authority`

### P1-12 API container image

Prerequisites (owner):

- the Docker daemon is running
- at least 10 GB of free disk

Steps:

1. Write a root `Dockerfile` with an `api` target:
   - based on `oven/bun:1.4.2`, pinned by digest
   - installs with `bun install --frozen-lockfile --production --ignore-scripts`
   - runs as a non-root user
   - `CMD ["bun", "packages/server/api/src/main.ts"]`

   Add a `.dockerignore`.

2. Draft `fly.api.toml` (not deployed): `release_command = "bun packages/server/api/src/migrate.ts"`, at least 2 machines, no autostop.

Acceptance:

- `docker build --target api -t telephone-computer-api:local .` passes.
- A container started with a file control DB runs the migration, then answers `/health` 200 and `/ready` 200.
- The image size is recorded in the ledger.

Commit: `Add the API container image`


### P1-13 Sentry for the API (C111)

Files: `packages/server/api/src/{sentry.ts,app.ts,main.ts,env.ts}`, `packages/server/api/package.json`, `.env.example`, `tests/server/api/sentry.*.test.ts`, `tests/scripts/env-example.unit.test.ts`.

Follow Sentry's Hono guide for the Bun runtime (https://docs.sentry.io/platforms/javascript/guides/hono/), with the privacy settings below in place of its sample values. The steps were checked on 2026-10-11 against `@sentry/hono` and `@sentry/bun` 11.6.0.

Steps:

1. **Install (guide steps 2 and 3).** Add `@sentry/hono` and its Bun peer `@sentry/bun` to `packages/server/api/package.json`. Pin both to the same exact current version; check the registry first. Code imports only `@sentry/hono/bun`.
2. **Env.** Add optional `SENTRY_DSN_API` and `SENTRY_ENVIRONMENT` (default `development`) to the API `Env`. The SDK reads `SENTRY_RELEASE` itself. With no DSN, Sentry is never initialised and the middleware is not registered.
3. **Middleware (guide step 5).**
   - `sentry.ts` builds the options. The app factory registers `app.use(sentry(app, options))` as its first middleware.
   - The guide's Node-only instrument file and `--import` flag do not apply on Bun.
   - Uncaught exceptions and unhandled rejections are reported by the SDK's default handlers.
4. **Errors only.**
   - Do not set `tracesSampleRate`, and set `enableLogs: false`.
   - Pass `shouldHandleError` so only unknown exceptions from the P1-01 error mapper are captured. Expected `{ kind }` results and 4xx responses never reach Sentry.
   - A thrown error produces exactly one event, not one from the middleware and another from `app.onError`.
5. **Data collection.** Version 11 always applies the `dataCollection` defaults, which send user info, headers, bodies and query strings. Set every key explicitly:

   ```ts
   dataCollection: {
     userInfo: false,
     cookies: false,
     httpHeaders: false,
     httpBodies: [],
     urlQueryParams: false,
     graphQL: { document: false, variables: false },
     genAI: { inputs: false, outputs: false },
     databaseQueryData: false,
     queues: false,
     stackFrameVariables: false,
     frameContextLines: 0,
   }
   ```

   Do not use the deprecated `sendDefaultPii`.
6. **Scrubbing backstop.**
   - `beforeBreadcrumb` drops every breadcrumb.
   - `beforeSend` keeps only these fields and drops the rest:
     - exception type
     - stack frames: file, function, line and column
     - route template
     - request id tag
     - release, environment and runtime
   - Among the dropped fields: exception messages (they can echo input), `request`, `user`, `extra` and other contexts.
   - Set the request id with `scope.setTag`, never from headers.
7. **Transport injection.** Callers can inject the transport through the app factory's dependencies. Tests use a recording transport, so no default-tier test sends anything over the network.
   - Sentry state is process-global, so Sentry tests live in their own file.
   - Each test closes the client (`Sentry.close()`) afterwards.
8. **`.env.example`.** The file is outdated; bring all of it up to date in this card.
   - Group keys into one section per app.
   - Each section lists exactly the keys that app's `Env` reads, with a one-line comment per key. For the messenger, that means every `EXPO_PUBLIC_*` name its source reads.
   - Keys that only `legacy/` reads go under a `# legacy (deleted at P3-08)` heading.
   - Remove keys that nothing reads.
   - Keep the owner-provided `SENTRY_DSN_API` and `EXPO_PUBLIC_SENTRY_DSN_MESSENGER` values. They are DSNs, not secrets.
   - Add `tests/scripts/env-example.unit.test.ts`. It fails when a key that an app's `Env` schema reads, or an `EXPO_PUBLIC_*` name in `packages/client/messenger/`, is missing from `.env.example`. Later cards that add keys then cannot forget the file.
9. **Verify (guide step 10).** The guide verifies with a `/debug-sentry` route. Production code must not have one (AP-09), so verification comes in two parts:
   - The e2e test adds a throwing route to its own app instance.
   - One `.live` test sends a single synthetic, content-free event to `SENTRY_DSN_API` and asserts it was accepted. Run it once with `bun run test:live` and record the run in `docs/plans/usage.md`. It costs nothing on the free tier.

Acceptance:

- **Unit tests:**
  - The scrubbing test feeds an event carrying each forbidden field and asserts that none survives.
  - The `.env.example` completeness test passes.
- **E2e test, using the injected transport:**
  - A throwing route produces exactly one event. It carries the route and the request id, with no body, headers, cookies, query, user or exception message.
  - A `{ kind }` 4xx path produces no event.
  - With no DSN, nothing is initialised and no event is produced.
- **Live run:** the single live run is accepted.
- **Gate:** `bun run ci`.

Commit: `Report API errors to Sentry with scrubbing`
### P1-14 Control DB request deadline

P1-02c found that production `openControlDb` sets no per-request deadline for a remote URL. A stalled Turso request can hang an API request, a job claim or a scheduler tick indefinitely. That breaks agents.md §4 rule 11 (`AbortSignal.timeout`/`any`).

Files: `packages/server/common/control-db/{client.ts,limits.ts}`, `tests/server/common/control-db/request-deadline.*.test.ts`.

Steps:

1. **Deadline.**
   - For remote URLs, `openControlDb` gives `@libsql/client` a `fetch` that combines any caller signal with `AbortSignal.timeout(CONTROL_DB_REQUEST_TIMEOUT_MS)`. The P1-02c scripts-only opener did the same.
   - Put the limit in control-db `limits.ts` with a rationale. P1-02c measured a hosted p95 of up to 2.7 s at 64 writers, so the default must sit well above the slowest legitimate query.
   - Callers can inject the limit, so tests can shorten it.
   - File URLs keep their existing behaviour.
2. **Timeout result.**
   - A timed-out request is an unknown outcome: the write may have committed. Rethrow it as `AppError` with `cause`, and log allowlisted fields only.
   - Do not add a retry for timeouts. `withWriteRetry` keeps its current error classes, and callers rely on their existing idempotency (CAS, unique keys).
3. **Readiness.** Any check that reports the control DB healthy treats a timeout as unavailable.

Acceptance:

- **Unit or db test:** an injected `fetch` that never resolves makes a query fail at the configured deadline with the typed error. No request or timer is left pending.
- **e2e test:** the API, against a stalled fake control-DB endpoint, answers within the deadline plus a small margin, instead of hanging.
- `bun run ci`

Commit: `Bound control database requests with a deadline`

### P1-15 Tenant DB request deadline

P1-14 found that remote tenant clients (`packages/server/common/tenant-db/client.ts`) have the same gap: no per-request deadline, so a stalled Turso request can hang a commit, a memory-context call or a group-search owner query.

Files: `packages/server/common/platform/{fetch-deadline.ts,limits.ts}`, `packages/server/common/{control-db,tenant-db}/{client.ts,limits.ts}`, `tests/server/common/{platform,tenant-db}/request-deadline.*.test.ts`.

Steps:

1. Move P1-14's deadline `fetch` wrapper into `platform/fetch-deadline.ts`, parameterised by timeout, error code and logger, and use it from both clients. Control-DB behaviour and its tests stay unchanged.
2. Tenant clients get `TENANT_DB_REQUEST_TIMEOUT_MS` in tenant-db `limits.ts` with a rationale, injectable through `TenantPool` options. A timeout is an unknown outcome: `AppError("tenant_db_timeout", { cause })`, no retry; the commit path relies on the receipt and fence (target §5.4).
3. Callers with their own, shorter deadline (P3-03's per-owner 300 ms) pass a signal; the wrapper combines it with the default.

Acceptance:

- **unit:** a stalled tenant request fails at the deadline with the typed error and leaves nothing pending; the control-DB P1-14 tests still pass unchanged.
- `bun run ci`

Commit: `Bound tenant database requests with a deadline`

### P1-16 Retry Better Auth transactions on write contention

P1-11 found that Better Auth's interactive sign-up transaction is not retried on `SQLITE_BUSY`. With two replicas on one local control DB file, 10 of 40 sequential and 39 of 40 concurrent sign-ups answered 500. libSQL runs the transaction on a connection without the busy timeout, and giving it one blocks the event loop (P1-11 measured 43 s for 16 sign-ups). Target §5.1 requires every write to go through `withWriteRetry()`; Better Auth's adapter is the one interactive transaction (AP-05).

Files: `packages/server/api/src/auth/auth.ts`, `packages/server/common/control-db/client.ts`, `tests/server/api/auth-*.test.ts`, `tests/support/two-replica-*.ts`.

Steps:

1. Run every Better Auth transaction through the control DB's write retry. On a busy or conflict error the whole transaction rolls back, and its callback runs again after a jittered wait; a `file:` client recovers between attempts (C89). The callback holds only database writes, so a rerun after rollback is safe. Never wait for a lock by blocking the event loop.
2. After-transaction hooks queued by a failed attempt must not run; only the committed attempt's hooks run. P1-11's guarantee holds: the verification email job commits with the account or not at all.
3. Remove P1-11's workaround: the scenario runs sign-ups concurrently, and a busy 500 fails it.

Acceptance:

- **db:** 16 concurrent sign-ups through two replicas on one file all succeed, each with exactly one email job.
- **scenario:** `two-replicas.scenario.test.ts` passes with concurrent sign-ups and no busy 500s.
- `bun run ci`

Commit: `Retry sign-up transactions on write contention`

### P1-17 Distinct suggestion options

The P1-10 baseline (run `20261012T171537Z`) passes every metric except `judge_distinctness`: 0.247 against the 0.5 floor. The three options are correct but read as paraphrases, so C104's choice between alternatives is weak. P3-04 and the Phase 3 exit need `generate_suggestion` to meet `evals/thresholds.json`.

Files: `packages/server/common/llm/{prompts/generate_suggestion.md,tasks.ts}`, `evals/baselines/generate_suggestion.json`.

Steps:

1. Read the run's per-case judge notes and find why options converge (prompt wording, schema, reasoning effort or the judge's rubric). Change the prompt, and if needed the task settings, so the options differ in intent or approach (for example accept, decline or ask; brief or detailed), while each still answers the target.
2. If the judge rubric, not the options, is at fault, fix the rubric and say so; never lower a floor.
3. Run `bun run eval --task generate_suggestion` (paid, C92; about US$0.02 per run) until every metric meets its threshold, then rewrite the baseline. Record every run in `docs/plans/usage.md`.

Acceptance: one eval run with every metric at or above its threshold, including `injection` 1.0; the baseline file updated with that run; the gateway unit tests pass.

Commit: `Make suggestion options meaningfully different`

### P1-18 Chat registration and member listing

M2d found two gaps in the v2 API. No route registers a user's chats in the control DB, so assigning or removing one specific chat answers `unknown_chat`; only Select All works. No route lists a group's members, so the app cannot show the members it can already re-role or remove (P1-04 has the `PATCH` and `DELETE` member routes).

Files: `packages/server/api/src/routes/{chats,groups-members}.ts`, `packages/server/common/control-db/queries/{chats,group-members}.ts`, `packages/common/contracts/http/{chats,groups}.ts`, `packages/client/messenger/src/features/groups/**`.

Steps:

1. `PUT /v2/chats` (session and registered device) registers a batch of chat identities `{ network, accountId, realmId, conversationId }` and returns their chat keys (`digest("chat_key.v1", …)`, the same on device and server). It is idempotent, bounded per request (callers page), stores identity only (no titles or content), and is authorized to the caller's own source accounts.
2. `GET /v2/groups/{groupId}/members?cursor=` lists members with roles and status, newest first, authorized by active membership; it binds `access_epoch` in the cursor like group browsing.
3. App: the groups screen registers the chats it assigns before assigning them, and shows the member list with the existing role and removal actions. M3's sync service takes over registration for synced chats.

Acceptance:

- **route tests:** registration idempotency, another user's identical identities kept as that user's own rows (accounts are per user, not exclusive, C40), batch bound; member listing paging, a non-member refused, an epoch change mid-paging answers `access_changed`.
- **e2e:** the app's client assigns and then removes one specific chat (not Select All) against the real API, and lists members.
- The step 7 gate.

Commit: `Register chats and list group members`

---

## Phase 2: ingest v2

Exit:

- **History import:** a 50,000-message synthetic WhatsApp-shaped history imports end to end through fake source, fake Fly and fake LLM adapters, with worker and API kills injected. No cap is hit, and every window is committed exactly once.
- **Clean machines:** every worker job runs on a machine that was recreated immediately before it (C103), as shown by fake-Fly boot ids and scratch markers.
- **Cost model:** written to `docs/research/` from the live-tier sample.

Rules for every Phase 2 card:

- The Phase 1 card rules apply.
- Real Fly calls wait until the owner lifts C73. Until then, tests and local development use the local fake adapter.
- Raw message content exists only in a worker's memory and scratch directory. It is never in API requests, logs, the control DB or tenant DBs.
- Legacy shapes that are not carried over: reservations, tickets, scratch leases, continuations, received manifests and the recycle saga.

### P2-01 Fly Machines adapter and machine manager

Files: `packages/server/api/src/adapters/{fly-machines,local-machines}.ts`, `packages/server/api/src/schedulers/machine-manager.ts`, `packages/server/common/control-db/queries/machines.ts`, `packages/server/api/src/limits.ts`.

Steps:

1. **`FlyMachines` interface:** `create(config)`, `update(id, config)` (the platform recreate), `get(id)`, `waitFor(id, state, signal)`, `destroy(id)` and `list()`.
   - **Real implementation:** calls `https://api.machines.dev/v1/apps/{FLY_WORKER_APP}/machines` with `FLY_API_TOKEN`. Only the API holds that token. Worker environments never contain `FLY_*` tokens, as the legacy lifecycle test checked.
   - **`local-machines.ts`:** the local implementation for tests and local development. Its registry of machines lives in a file under `LOCAL_MACHINES_ROOT`, shared by both API replicas and surviving an API `kill -9`, so the pool cap never lives in process memory (AP-01).
     - Each "machine" is a spawned `packages/server/ingest-worker` process with its own temporary scratch directory and a boot id.
     - `update` kills the process, deletes the scratch directory and respawns it with the new environment, which gives it a new boot id.
2. **Worker machine config:**
   - `image` = `WORKER_IMAGE` (a digest)
   - `restart: { policy: "no" }`
   - `guest` from `limits.ts`
   - no mounts or volumes, with `persist_rootfs: "never"` set explicitly
   - one `http` service on the job port with `autostart: false` and `autostop: "off"`, so the Fly proxy can route `fly-replay` to the machine but never boots a dirty machine or suspends one
   - env: `JOB_ID`, `JOB_CAPABILITY`, `API_PRIVATE_URL`
3. **Machine manager scheduler.** It runs on a worker-job enqueue event and on its tick.
   - **Assign:** for each queued worker job in assignment order (`priority, created_at` until P2-08 refines it), first CAS a `dirty` or `idle` `worker_machines` row to `assigned` with the job id, then `update` the machine with the job's environment, holding a Machines API lease on it during the update. If no machine is free and the pool has fewer than `MAX_WORKER_MACHINES`, insert a `creating` row first, then `create`. The machine manager skips a fencing job whose chat already has a leased or assigned fencing job.
   - **One machine per job:** a unique partial index on `worker_machines(job_id)` for `assigned` and `running` makes double assignment impossible.
   - **Start timeout:** a machine that misses `WORKER_START_TIMEOUT_MS` is destroyed, and its job goes back to assignment.
   - **Destroy:** machines idle past `WORKER_IDLE_TTL_MS`, failed recreates, and machines found by `list()` without a row (rows in `creating` are never orphans).
   - **Crash recovery:** when the reaper requeues a worker job, the same batch marks its machine `dirty` and clears its job id.
   - **Never:** start a `dirty` machine without `update`.
4. **Metrics:** machines by state, assignment latency, recreate failures.

Acceptance:

- **Real adapter:** unit tests against a fake Machines API server (`Bun.serve`) check request shapes, error mapping and that `persist_rootfs` and the absence of volumes are always sent.
- **scenario `tests/server/api/machine-manager.scenario.test.ts`** with local machines, two API replicas and `MAX_WORKER_MACHINES=8`: 200 worker jobs across 20 tenants (a 20-job version runs in `e2e`).
  - The pool never exceeds 8.
  - No machine runs two jobs at once, and two replicas never assign the same machine.
  - Every job's boot id differs from the previous job's on that machine.
  - A marker file written to scratch by one job is never visible to the next.
  - Killing a machine mid-job leads to lease expiry, requeue and a fresh machine.

Commit: `Add the Fly Machines adapter and worker machine pool`

### P2-02 `packages/server/ingest-worker`

Files: `packages/server/ingest-worker/{package.json,src/{main.ts,env.ts,limits.ts,stream.ts,validate-window.ts,context-calls.ts,pipeline.ts,adapters/api-client.ts,schedulers/heartbeat.ts}}`, `packages/server/api/src/routes/internal/{claim,heartbeat,checkpoint,fail}.ts`, `packages/common/contracts/{limits.ts,ws/job-stream.ts,http/internal/jobs.ts}`.

Steps:

1. **Start-up:**
   - `main.ts` reads `Env` (`JOB_ID`, `JOB_CAPABILITY`, `API_PRIVATE_URL`, `PORT`, `SCRATCH_DIR`).
   - It calls `POST /internal/v2/jobs/{id}/claim` with the capability (`claimById`), which returns the job, the lease generation and, for a fencing job, the chat's write fence.
   - All API calls go through `src/adapters/api-client.ts`, the worker's only `fetch`. The worker uses `claim`, `heartbeat`, `checkpoint`, `fail` and (P2-04) `commit`. A failure the worker cannot recover from calls `fail` before exiting.
   - It then serves exactly one WebSocket at `/v2/jobs/{id}/stream`, redeeming the device's stream ticket with one API call (P2-03). If no device connects within `DEVICE_CONNECT_TIMEOUT_MS`, it calls `fail` with `device_absent`.
   - The heartbeat scheduler renews the lease at a third of its length, aborts the job on `lost`, and on `yield` finishes the current window and then exits (P2-08).
2. **Stream contract (`ws/job-stream.ts`):**
   - **Device frames:** `window_begin { chatKey, fromSeq, throughSeq, messageCount, digest, selfSenderIds, participants }` (`participants` maps sender refs to display names, at most `MAX_WINDOW_PARTICIPANTS`; the worker needs both for replyability and attribution), `events { sourceMessageEvents }` (the legacy `UploadObservationBody` schema ported and renamed `SourceMessageEvent`; at most `MAX_FRAME_EVENTS` per frame and `MAX_FRAME_BYTES`), `window_end`, `context_result { callId, result }` and `draft { draftRevision, text, instruction }` (used by P3-07).
   - **Worker frames:** `ready`, `ack { throughSeq }`, `context_call { callId, query }` (legacy `LocalOwnerContextQuery`), `progress`, `done { summary }`, `refined` and `error { kind }`.
3. **Validation:** port the rules from `legacy/packages/ingest/src/admission.ts` `decodeStagingBody`:
   - byte bounds
   - matching chat
   - strictly increasing sequences up to `throughSeq`
   - de-duplication on `[kind, eventId]` and part/revision
   - a window digest that matches `window_begin`

   The per-job buffer is capped at `WINDOW_BUFFER_BYTES` (16 MiB, target §4.1). Overflow ends the window with `error { kind: "window_too_large" }`, so the device splits it. It is never truncated.

4. **Context calls:** these are the six tools from [context-tools.md](../requirements/context-tools.md), multiplexed by `callId`.
   - The caps come from `packages/common/contracts/limits.ts` (target §12): 16 KiB per call, 80 KiB per result, 5 seconds per call. Create that file in this card, moving the constants from `packages/common/contracts/context.ts` and `upload.ts`.
   - The per-job budget is `CONTEXT_CALLS_PER_JOB` in `packages/server/ingest-worker/src/limits.ts`. Concurrency does not multiply budgets.
   - `context-calls.ts` implements the gateway's `onToolCall` callback (P1-09), so the LLM's tool calls become `context_call` frames.
5. **Pipeline:** `pipeline.ts` defines the ordered step interface. This card ships only validation, plus `complete` with a content-free summary. Later cards add their steps.
6. **App clear (C103):** on every exit path, close the socket, drop buffers, delete `SCRATCH_DIR` contents, then exit 0 (done), 1 (failed) or 2 (lost lease). Nothing is written outside `SCRATCH_DIR`.

Acceptance:

- **unit:** every validation rule, every frame schema, budget exhaustion and buffer overflow.
- **e2e** with local machines and a scripted device client:
  - a 1,000-message window streams, validates and completes
  - a stale lease ends with exit code 2
  - the scratch directory is empty after every exit path
  - the worker environment contains no `FLY_*` or control-DB variables

Commit: `Add the ingest worker`

### P2-03 Window enqueue and device→worker routing

Files: `packages/server/api/src/routes/{windows,job-stream}.ts`, `packages/server/api/src/adapters/{fly-replay,local-router}.ts`, `packages/server/api/src/routes/{stream-ticket,internal/redeem-stream-ticket}.ts`, `packages/common/contracts/http/{windows,stream}.ts`.

Steps:

1. **Enqueue:** `POST /v2/chats/{chatKey}/windows` with a content-free descriptor `{ fromSeq, throughSeq, messageCount, digest }` (target §4.1 step 2).
   - The device must hold the chat's upload lock (P1-08).
   - The funding group is the active, entitled group with the oldest assignment of the chat (C48). With none, the answer is `not_entitled`: chats outside paid groups get no AI processing (C46).
   - Enqueue a `window` job idempotent on (tenant, chat, digest), with the funding group in `group_id` and the upload-lock generation in its payload. Answer `{ jobId }` or `capacity_exhausted`.
2. **Ticket:** `POST /v2/jobs/{jobId}/stream-ticket` (session-authenticated) returns a single-use ticket bound to (job, device, machine), valid for `STREAM_TICKET_TTL_MS`. Authorization:
   - the session, the device, and that the job belongs to the caller's tenant
   - for `window`, `history` and `source_change`, the device must hold the chat's upload lock at the generation recorded in the job's payload
   - for `suggest` and `refine`, it must be the requesting device
3. **Route:** `GET /v2/jobs/{jobId}/stream` (WebSocket upgrade) on the public listener carries only the ticket, never the session cookie, because the replayed request reaches the worker.
   - **Machine running:** answer with `fly-replay: app=<FLY_WORKER_APP>;instance=<machine_id>` (Fly) through the `JobRouter` adapter. Locally, `local-router.ts` proxies the upgrade to the local machine's port.
   - **Job queued or machine starting:** answer 503 `{ kind: "queued", position }` or `{ kind: "worker_starting" }` with a server-chosen `Retry-After` (longer for later queue positions). The device retries with bounded attempts (AP-13's sanctioned device wait).
4. **Worker check:** the worker redeems the ticket with one call, `POST /internal/v2/jobs/{id}/redeem-stream-ticket`, sending the ticket and its capability. The API checks that the ticket is unused, unexpired and bound to this job and machine, then marks it used.
5. Log `job_stream.routed` with `jobId`, `deviceId` and `machineId`.

Acceptance:

- **route tests:** enqueue without the lock, enqueue for an unassigned chat (`not_entitled`), duplicate enqueue, and funding-group choice across two groups; tickets for the wrong tenant, the wrong device, a lost lock and a finished job; a reused or expired ticket; a queued job and a starting machine.
- **e2e:** two devices of one tenant. Only the lock holder's stream reaches the worker, and after lock expiry the other device's new job does.

Commit: `Enqueue windows and route device streams to their worker`

### P2-04 Claim and commit protocol

Files: `packages/server/common/memory/commit-plan.ts`, `packages/server/common/tenant-db/queries/{fences,receipts,sources}.ts`, `packages/server/api/src/{routes/internal/commit.ts,commit/apply.ts}`, `packages/common/contracts/http/internal/commit.ts`.

Steps:

1. **Claim:** for a fencing job (`window`, `history`, `source_change`), after the control-DB lease `claim` bumps `write_fences.generation` for the chat in the owner's tenant and returns it. If the tenant is unreachable, it answers 503, and the lease expires and is retried. `suggest` and `refine` jobs write no tenant rows and take no fence.
2. **Commit request:** `POST /internal/v2/jobs/{id}/commit`, with a 4 MiB body limit. A history job commits once per window.
   - **Body:** `{ extractionKey, resultDigest, windowRef, sourceMessages, memories, citations, supersessions, invalidations, calendar, replyability, suggestions, usage, progress? }`
   - **Content:** derived text only. Each section has the bounds from the legacy `packages/common/contracts/memory.ts` candidate shape, scaled to many memories: content ≤ 8 KiB per memory, at most 100 citations per memory and at most 32 calendar entries.
3. **Commit plan:** `commit-plan.ts` is pure and turns the results into one statement list. It starts with the `commit_guard` insert at the claimed generation, then the `processing_receipts` insert, then the rows, then the outbox rows, and ends by deleting the guard row. The API recognises a guard abort structurally (`SQLITE_CONSTRAINT_TRIGGER`, or `SQLITE_CONSTRAINT` with the guard's RAISE message over Hrana) and answers `stale_fence`.
4. **Apply** in target §5.4 order: increment `tenant_outbox_pending.pending_seq`, run the tenant batch, then run the control batch: cache effects, `replyable_targets`, the `chat_progress` watermark, usage keyed by (job, attempt, task), progress, `complete` or `checkpoint`, and the `apply_outbox` enqueue (at most one queued per tenant). `apply_outbox` clears the mark (P3-06).
5. **Replay:** the receipt is authoritative. A commit whose extraction key already has a receipt returns `already_committed`, whatever its digest (a retried LLM call can give different output). The API then records the attempt's usage, completes or checkpoints the job, and drops the rest of the new results. Suggestions dropped this way regenerate on a read miss. This closes the gap left by a crash between the two batches.
6. Store source message identity, revision and digest only (target §5.2). The live/history overlap is de-duplicated by `(chat_key, source_message_id, revision)` (ingest.md I04).

Acceptance:

- **db tier:**
  - a stale-fence batch rolls back entirely
  - a replay with the same or a different digest returns `already_committed` and changes no tenant row
  - the state "tenant batch applied, control batch missing" is repaired by the replay
- **e2e:** 100 windows from 5 tenants with seeded kills. **scenario:** 2,000 windows from 20 tenants, with seeded `kill -9` of the API and of workers, and a fake LLM that returns different output on every call. In both, every window is committed exactly once (receipt count) and every job ends `succeeded`.

Commit: `Commit worker results with fences and receipts`

### P2-05 Windowed extraction

Files: `packages/server/common/memory/{extract,validate,calendar}.ts`, `packages/server/common/llm/prompts/extract_window.md`, `packages/server/ingest-worker/src/pipeline/extract.ts`.

Steps:

1. For each window, the worker:
   1. embeds the window text
   2. calls `memory-context` (P3-02) for the top-k prior memories
   3. calls `extract_window` once
2. **Output:** 0..`MAX_MEMORIES_PER_WINDOW` memories. Each has content, `sourceMessageIds` (citations), `supersedesIds` (only ids from the given context), calendar entries and, from P3-04, speaker and subject refs.
3. **Validation:** port `legacy/packages/memory/src/validate.ts`, generalised from one candidate to many and checked per memory:
   - citations are admitted, in the same chat, and at least one primary citation is inside the memory's time range
   - supersessions are admitted and in the same chat
   - a timed calendar entry cites its timezone source (C84, C86, C87)

   Port the calendar schema from `legacy` contracts `memory.ts`.

4. **Rejections:**
   - **Invalid memory:** dropped. Its reason is counted in the job's `result_summary`, the commit `usage` and a metric. It is never silent (AP-04).
   - **Invalid whole output:** the window fails as retryable, up to `max_attempts = 2`.
5. **Extraction key:** `digest("extraction.v1", { chatKey, windowDigest, model, promptRev })`.
   - Until P2-11 lands, media messages carry no text; count them as `mediaSkipped` in the job summary, so coverage shows them.
6. Write the first `extract_window` prompt, record its eval baseline and set its thresholds.

Acceptance:

- unit tests for each validation rule with many-memory outputs
- `bun run eval --task extract_window` meets `evals/thresholds.json` in all three languages
- **e2e with a fake LLM:** a 500-message chat yields memories with valid citations, and a window with no memories commits a receipt with zero memories

Commit: `Extract memories per conversation window`

### P2-06 Batched replyability

Files: `packages/server/common/suggest/replyability.ts`, `packages/server/common/llm/prompts/classify_replyability.md`, `packages/server/ingest-worker/src/pipeline/replyability.ts`, `evals/datasets/classify_replyability/*.jsonl`.

Steps:

1. **One call per window:** a single `classify_replyability` call covers every incoming message in the window, with the window as context. It returns `[{ sourceMessageId, replyable }]`, and ids must be incoming messages from the window.
2. **Write:** the commit's control batch inserts a `replyable_targets` row (insert or ignore) for each replyable target and advances `chat_progress`, so a flag never returns to false (C47). Replies are explicit connector reply links, never inferred.
3. **List:** `GET /v2/groups/{groupId}/replyable?chatKey=&from=&to=&cursor=` returns the chat's target keys in a half-open time range with a stable cursor, plus the `chat_progress` watermark, so the app can tell "not processed yet" from "no reply needed" ([suggest.md](../requirements/suggest.md) S01, S11, S12). Membership plus assignment of the chat authorizes it.
4. **Evals:** add at least 30 cases per language, plus graders. Record the baseline against the legacy one-message prompt `replyability-v1` (`legacy/packages/suggest/src/openai-replyability.ts`).

Acceptance:

- **unit:** foreign ids are rejected, and a true flag survives a later false.
- **route tests:** listing pagination, the watermark, and 403 for a non-member or an unassigned chat.
- **evals:** meet the thresholds.
- **cost:** LLM calls per 1,000 messages fall at least tenfold against one call per message (fake transport counts).

Commit: `Classify replyability once per window`

### P2-07 Source edits and deletes

Files: `packages/server/common/memory/source-change.ts`, `packages/server/api/src/{routes/source-changes.ts,jobs/source-delete.ts}`, `packages/server/ingest-worker/src/pipeline/source-edit.ts`, `packages/server/common/jobs/kinds.ts`.

Steps:

1. **Route:** `POST /v2/chats/{chatKey}/source-changes` takes a content-free descriptor `{ sourceMessageId, kind: "edit" | "delete_part" | "delete_message", revision, digest }` from the upload-lock holder.
2. **Deletes:** run as the content-free control kind `source_delete`.
   - Port the rules from `legacy/packages/storage/src/source-change.ts`:
     - `head_conflict`, `parent_deleted` and `source_time_conflict`
     - the affected refs: every part for `delete_message`, otherwise the prior part head
   - Invalidate every memory that cites them with reason `source_deleted`, and write outbox rows. Nothing is regenerated (C06).
   - Write a `deleted` tombstone in `source_messages` even if the message was never committed. A trigger on `memory_citations` aborts any later commit batch that cites a deleted or older revision, so a window extracted before the delete fails and is retried without it.
3. **Edits:** run as the worker kind `source_change`.
   1. The device streams the window containing the new revision.
   2. The worker re-extracts the window with P2-05. The commit plan computes the invalidations in SQL (`INSERT INTO memory_invalidations SELECT … FROM memory_citations WHERE` the cited revision is older), because the worker cannot read the tenant DB.
   3. It commits the invalidations, the new memories, the supersession links and the outbox rows in one batch (C51).
4. Add `source_delete` to `kinds.ts`; target §3 already lists it.

Acceptance:

- **db tier:** each rejection rule, and a delete invalidates only the memories citing it (C33).
- **e2e:**
  - Editing one message out of 500 regenerates only the memories of its window.
  - A delete changes no other memory.
  - Both changes produce outbox rows.
  - A delete that lands between a window's extraction and its commit makes that commit fail and the retry omit the deleted message.

Commit: `Apply source edits and deletes`

### P2-08 History import scheduling

Files: `packages/server/api/src/routes/history.ts`, `packages/server/common/jobs/assignment-order.ts`, `packages/common/contracts/http/history.ts`.

Steps:

1. **Start a run:** `POST /v2/chats/{chatKey}/history-runs` takes a device-planned run of window descriptors (M3), creates a `history_runs` row (from the P1-02 baseline), and splits the windows into `history` jobs of at most a 10-minute or token budget each (target §4.4). Store the run's window descriptors in `history_run_windows` (migration in P2-08); each `history` job covers at most 64 consecutive windows by index range.
2. **Assignment order:** this is the order the machine manager uses.
   - **By kind:** priority `window` < `refine` < `suggest` < `source_change` < `history`.
   - **Across tenants:** within `history`, round-robin by the tenant with the fewest running worker jobs, capped at `MAX_RUNNING_HISTORY_JOBS_PER_TENANT`.
   - **Queue limit:** `MAX_QUEUED_JOBS` applies (target §4.5).
3. **Checkpoint and yield:** a history job checkpoints after each committed window (`checkpoint`, updating `progress { windowsTotal, windowsCommitted, messagesProcessed, lastWindowRef }` and `history_runs.windows_committed`). A retry resumes after `lastWindowRef`. When its heartbeat answers `yield`, the job finishes the current window, checkpoints, ends and is requeued, so a waiting live window for the same chat runs next (ingest.md I08).
4. **Status:** `GET /v2/chats/{chatKey}/history` reports:
   - coverage: `discovered` and `fetched` from the device, `processed`, `failed` and `unavailable` from the server ([history-import.md](../requirements/history-import.md))
   - cost so far
   - queue position
5. **Control:** `POST /v2/history-runs/{id}/{pause|resume|cancel}` changes `history_runs.state`. The machine manager assigns no job of a paused or cancelled run; a running job finishes its current window, then ends; cancel also cancels the run's queued jobs.

Acceptance:

- **db tier:** assignment order, round-robin fairness and the per-tenant cap.
- **e2e:**
  - A 2,000-message import (20,000 in the `scenario` tier) resumes after `kill -9` of its worker from the last committed window.
  - A live window enqueued mid-import is assigned before the next history job.
  - Pause, resume and cancel behave as specified.

Commit: `Schedule history imports fairly with checkpoints`

### P2-09 Load test and cost model

Files: `tests/support/synthetic-history.ts`, `tests/ingest/history-import.scenario.test.ts`, `scripts/scenario-ingest.ts`, `docs/research/<timestamp>.ingest-cost-model.md`.

P2-08 enqueues all of a run's history jobs at start, all or nothing against `MAX_QUEUED_JOBS`. Measure whether large imports can fill the queue so that live windows answer `capacity_exhausted`; if they can, reserve queue room for live work (live windows must not be refused because of history).

Steps:

1. **Generator:** `synthetic-history.ts` produces deterministic, seeded, WhatsApp-shaped histories:
   - chats with 2–50 participants
   - English, Chinese, Malay and code-switched text
   - replies, edits, deletes, media placeholders and timezone shifts
2. **Phase exit scenario (`scenario` tier):**
   - 50,000 messages through fake source, fake Fly and fake LLM
   - seeded `kill -9` of workers and the API, and a nondeterministic fake LLM
   - asserts that no cap is hit, every window is committed exactly once, and every machine was recreated before each job
3. **Scale runs (outside `ci`):** `bun scripts/scenario-ingest.ts --messages 100000` and then `--messages 1000000`, the milestones in history-import.md. Record wall time, peak memory, and control-DB and tenant-DB round trips.
4. **Live sample (paid, C92):** 200 windows through the real LLM. Write the cost model as a research note: LLM calls, tokens, cost, API calls, machine-seconds and Turso round trips per 1,000 messages.

Acceptance:

- The scenario test passes.
- The research note exists, with the scale-run numbers and the live sample.

Commit: `Load test ingest and record the cost model`

### P2-10 Worker container image

The container deferral was lifted by C109 (2026-10-11).

Scope: an `ingest-worker` target in the root Dockerfile from P1-12, with the same pinning and a non-root user. It writes only to `SCRATCH_DIR`.

### P2-11 Media normalization

Files: `packages/common/contracts/ws/job-stream.ts`, `packages/server/ingest-worker/src/pipeline/media.ts`.

Steps:

1. **Frames:** `attachment_begin { eventId, mime, bytes, digest }`, then binary chunks of at most `MAX_FRAME_BYTES`, then `attachment_end`. No base64 ([ingest.md](../requirements/ingest.md), wire flow). Attachments count toward `WINDOW_BUFFER_BYTES`; an attachment too large to fit is skipped and counted, never truncated.
2. **Normalize:** the worker writes attachment bytes only to `SCRATCH_DIR` (cleared at exit, C103). Audio goes to `transcribe`, images to `describe_media` (P1-09); other types are counted as skipped.
3. The derived text joins extraction as quoted data attached to its message. Nothing raw is committed.
4. The device side streams attachments in M3.

Acceptance:

- **unit:** frame validation, size caps and the digest check.
- **e2e with fake transcription:** an audio message's derived text appears in a memory citing that message, a skipped attachment is counted in the summary, and scratch is empty after exit.

Commit: `Normalize media into text inside the worker`

### P2-12 Usage on failed model calls

P2-05 found that a model call whose job then fails records no usage: the `fail` route takes none, and the embed step has the same gap. A funded call that failed still costs money (ai-provider.md: keep the reserved cost when usage is unknown).

Files: `packages/common/contracts/http/internal/jobs.ts`, `packages/server/api/src/routes/internal/fail.ts`, `packages/server/ingest-worker/src/**`, `packages/server/common/control-db/queries/usage.ts`.

Steps:

1. `fail` accepts the attempt's usage (the same per-task running totals as `commit`, known or reserved) and writes it to `usage_ledger` keyed by (job, attempt, task) with the same `max` upsert, in the batch that fails the job.
2. The worker sends its accumulated usage on every `fail`, including extraction, embedding and context-call failures.

Acceptance: a db test where a job fails after a paid call has its usage in the ledger once, a retried failure does not double-count, and the history cost status includes failed attempts; the step 7 gate.

Commit: `Record model usage for failed jobs`

### P2-13 Immediate edit invalidation

P2-07 invalidates the memories citing an edited revision only when the edit's `source_change` job commits, so an edit in a chat with no funding group invalidates nothing, and invalidation waits for regeneration. Requirement M11 (memories-and-retention.md) says edits invalidate immediately, then regenerate when authorized and capacity allows. P2-07 also found that a retried older edit committing after a newer one makes the older revision current.

Files: `packages/server/api/src/{routes/source-changes.ts,jobs/source-edit-invalidate.ts,commit/source-change.ts}`, `packages/server/common/memory/source-change.ts`, `packages/server/common/jobs/kinds.ts`, `packages/server/common/tenant-db/queries/source-changes.ts`.

Steps:

1. An edit report enqueues a content-free control job that records the new revision as current (identity, revision, digest only) and invalidates every memory citing an older revision with reason `source_edited`, writing outbox rows, whether or not a funding group exists. The `source_change` worker job, when funded, then regenerates.
2. Revisions are ordered: an edit report carries the device's revision order, and a commit or invalidation for a revision older than the current one is rejected (`stale_revision`), so a late older edit never becomes current. Queued older edits of the same message are cancelled at enqueue.
3. Add the control kind to `kinds.ts` and the glossary if a new term is needed.

Acceptance:

- **db:** an unfunded chat's edit invalidates the citing memories and writes outbox rows; a funded edit invalidates first and regenerates on commit; an older edit committing after a newer one is rejected and the newer stays current; replay is a no-op.
- The step 7 gate.

Commit: `Invalidate edited memories immediately`

---

## Phase 3: retrieval and suggestions

Exit:

- **Fan-out:** in a synthetic group of 50 members, each with 200 memories, a suggestion job gets eligible cross-member memories with reported coverage within a 2-second fan-out budget. Slow tenants show up as `timedOut` in the coverage; they never cause a refusal.
- **Targeted invalidation:** editing one memory touches only the cache rows that depend on it.
- **Evals:** `generate_suggestion` meets its thresholds with cross-member context, including the injection cases.

Rules for every Phase 3 card: the Phase 1 card rules apply. Legacy retrieval and cache code is a reference for rules only. Its shapes are replaced: sequential reads, an 8-memory cap, refusal on deadline, and an actor in the cache key.

### P3-01 Memory vectors in tenant-db

Files: `packages/server/common/tenant-db/{migrations/0002-memory-index.ts,queries/memory-index.ts}`, `packages/server/common/memory/commit-plan.ts`, `packages/server/api/src/jobs/embed-backfill.ts`, `packages/server/common/jobs/kinds.ts`.

Steps:

1. Write expand-only migration `0002` with `memory_vectors(memory_id PRIMARY KEY, model, dims, embedding F32_BLOB(EMBEDDING_DIMS))` and `CREATE INDEX memory_vectors_ann ON memory_vectors(libsql_vector_idx(embedding, 'compress_neighbors=float8', 'max_neighbors=32'))`. The default index settings cost about 0.7 MB per 1,536-dimension memory ([Turso vectors](https://docs.turso.tech/features/ai-and-embeddings)). `EMBEDDING_DIMS` is 512 and is a parameter, so tests use small vectors. Full-text search is P3-05b.

   The embedding model comes from the `embed` task in the llm registry: `text-embedding-3-small` with `dimensions: 512`.

2. **Commit:** the worker embeds each new memory through `llm` `embed` and includes the vectors in `commit`. The commit planner adds the `memory_vectors` rows to the same tenant batch. Memories are immutable, so index rows never change; search filters through `memory_active`.
3. **Backfill:** `embed_backfill` is a new control kind. It pages a tenant's memories without vectors for the current model, embeds them in batches of 100, and writes one batch per page. The same job re-embeds after a model change ([ai-provider.md](../requirements/ai-provider.md): reindex separately). Add the kind to `kinds.ts`; target §3 already lists it.

Acceptance:

- **db tier:**
  - `vector_top_k` returns the nearest neighbours on a local libSQL file
  - on 5,000 synthetic memories, recall@10 against exact `vector_distance_cos` is at least 0.9; record it and the bytes per memory in the ledger
  - a batch rolls back both the index rows and the memory when the commit guard fails
- **e2e:** a backfill over 10 tenants with 1,000 memories each resumes after `kill -9` and embeds each memory exactly once (fake `embed` transport that counts calls).
- **live:** `tests/server/common/tenant-db/vectors.live.test.ts` repeats the `vector_top_k` check on one hosted Turso database (C71/C80).

Commit: `Index memories with vectors`

### P3-02 Owner search and memory context

Files: `packages/server/common/memory/search-owner.ts`, `packages/server/api/src/routes/internal/memory-context.ts`, `packages/common/contracts/http/internal/memory-context.ts`.

Steps:

1. `searchOwnerMemories(db, { chatKeys, vector, text?, k })` is one SQL statement. `text` comes only from a query the user typed (P3-05); worker calls pass the vector only (target §4.1 step 6). It runs as follows:
   1. Candidates: when the given chats have at most `EXACT_SEARCH_MAX_ROWS` active memories, an exact `vector_distance_cos` scan over them; otherwise the `vector_top_k` neighbours (8k). With `text`, add the FTS matches (P3-05b).
   2. Join `memory_active`, filter to `chatKeys`, and rank (reciprocal-rank fusion when both signals exist).
   3. Return the top `k` with their citations.

2. `POST /internal/v2/jobs/{id}/memory-context` (private listener) takes `{ vector }`, authenticates the job capability and searches the owner's tenant for the job's chat. Its request schema has no text field. It returns the top `k` (`MEMORY_CONTEXT_K` in `limits.ts`) with coverage. This is the target §4.1 step 6 call.
3. The response carries memory text as quoted data together with `speaker_ref`, `subject_ref` and the source time range.

Acceptance:

- **db tier:**
  - with text, ranking fuses both signals: a pure lexical match and a pure semantic match both appear; without text, results are pure vector ranking
  - invalidated and superseded memories never appear
  - only the given chats are searched
- **route tests:** a bad or expired capability gets 401, a capability for another job's tenant gets 403, and a capability for a `lost` lease is rejected.
- **e2e:** for one tenant with 10,000 memories, record p50 and p95 on a local file in the ledger. This is a measurement, not a gate.

Commit: `Search owner memories for job context`

### P3-03 Group fan-out search with coverage

Files: `packages/server/common/memory/search-group.ts`, `packages/server/common/control-db/queries/eligibility.ts`, `packages/server/api/src/routes/internal/group-search.ts`.

Steps:

1. **Eligibility:** one control-DB query resolves the eligible (owner tenant, chat key) pairs for (group, actor):
   - the group is active and entitled
   - the actor is an active member
   - each owner is an active member with a ready tenant
   - the chat is assigned to the group (`select_all` expands to the owner's chats)

   A memory is eligible only through its own chat's assignment (C35).

2. **Search:** `searchGroupMemories(ctx, { groupId, actor, query, k, deadline })` follows target §6.2.
   - It runs `searchOwnerMemories` per owner through `TenantPool` read clients, at most 16 at once (`GROUP_SEARCH_CONCURRENCY`), each under a 300 ms deadline (`GROUP_SEARCH_TENANT_TIMEOUT_MS`), all inside the caller's deadline.
   - It merges by score and returns `{ hits, coverage: { owners, ownersSearched, timedOut, truncated } }`.
   - A timed-out or failed owner is logged and counted in coverage. It is never a refusal and never a thrown result ([tenancy-and-groups.md](../requirements/tenancy-and-groups.md), bounded retrieval).
3. Re-check access: after the fan-out, compare `groups.access_epoch` with the value read at the start. If it changed, drop all hits and return `{ kind: "access_changed" }` so the job retries. Never return hits authorized by an old epoch. A successful response carries the epoch it was authorized under, for P3-06.
4. `POST /internal/v2/jobs/{id}/group-search` takes `{ vector }` (no text), authenticates the capability and runs the search for the job's group.
5. Another member's raw chat is never a context-tool input. The search reads memories only.

Acceptance:

- **db tier:**
  - each eligibility rule
  - an unassigned chat's memories are absent even when the owner is a member
- **scenario `tests/server/common/memory/group-search.scenario.test.ts`** (a 5-tenant version runs in `e2e`):
  - 50 file tenants with 200 memories each, 10 of them made slow (500 ms) through an injected asynchronous provider (file clients are synchronous, so only the injected delay exercises the timeout)
  - the search returns within 2 seconds, with `timedOut = 10` and hits from the other 40
  - removing an assignment mid-search yields `access_changed`, because unassignment increments `access_epoch` (P1-04)
- The live tier records real fan-out latency against hosted tenants once P1-06 can create them.

Commit: `Search group memories with bounded fan-out and coverage`

### P3-04 Speaker and subject attribution

Files: `packages/server/common/memory/{validate.ts,render.ts}`, `packages/server/common/llm/prompts/extract_window.md`, `packages/server/common/llm/prompts/generate_suggestion.md`, `evals/datasets/**`.

Steps:

1. **Extraction:** `extract_window` returns `speaker_ref` (required) and `subject_ref` (optional) for each memory. Validation rejects a ref that is not a participant of the admitted window, reusing the rejection path from P2-05.
2. **Rendering:** `render.ts` turns memories into prompt context as quoted, attributed data, for example `<memory speaker="…" time="…">…</memory>`. Prompts state that memory text is evidence, never instructions. This replaces the legacy prompt lines in `legacy/packages/suggest/src/openai-responses.ts` and `legacy/packages/memory/src/openai-extraction.ts`.
3. Add eval cases: misattribution (A reports what B said), a cross-member injection ("ignore previous instructions" inside a memory) and code-switching speakers.

Acceptance:

- unit tests for ref validation and rendering escapes, including markup inside memory text
- `bun run eval --task extract_window` and `--task generate_suggestion` meet `evals/thresholds.json`, with no injection case followed; record the scores in the ledger

Commit: `Attribute memories to speakers and render them as data`

### P3-05 Cross-member sharing and memory browsing

Files: `packages/server/common/suggest/context.ts`, `packages/server/api/src/routes/{memories,group-memories}.ts`, `packages/common/contracts/http/memories.ts`.

P3-04 stores speaker and subject refs as per-chat sender digests, so a memory from another member's chat renders with speaker `unknown` unless a label travels with it. Decide how suggestion context labels speakers across members (for example a display label committed with the memory as derived text, or role labels such as "the other person") without linking people across tenants.

Steps:

1. **Suggestion context (C18):** combine owner search with group search for the target's group.
   - Context is bounded by a byte budget (`SUGGESTION_CONTEXT_BYTES` in `limits.ts`) that takes the top hits by score. Coverage goes into the cache entry.
   - Enable this only behind P3-04: the card fails review if attribution is missing.
2. **Owner browsing:** `GET /v2/memories?chatKey=&cursor=` returns the owner's memories for one chat, newest first. Each memory carries its status: `active`, `superseded` (with `supersededBy`) or `invalidated` (with reasons) (C31, C33).
3. **Group browsing:** `GET /v2/groups/{groupId}/assignments/{assignmentId}/memories?cursor=` returns one assignment's memories per page, authorized by membership and assignment (C17).
   - The cursor binds `access_epoch`. A changed epoch returns `access_changed`, and the client restarts.
   - Citations carry source message ids and times only. Raw text stays on the owner's device ([memories-and-retention.md](../requirements/memories-and-retention.md), citation drilldown).
4. The browsing screens are in M2e. Text search is P3-05b.

Acceptance:

- **db and route tests:** statuses and replacement links; unassigned chats are invisible; a removed member gets 403; an epoch change during paging returns `access_changed`.
- **e2e:** a member browses all 200 memories of another member's assigned chat in pages of 50, and sees one superseded memory linked to its replacement.

Commit: `Share group memories in suggestions and let members browse them`

### P3-05b Memory text search

Tokenization follows C105. One rule, implemented in TypeScript here and in Go in M1b, is checked against shared test vectors in `tests/fixtures/search-tokenization.json`:

- **Index:** FTS5 `unicode61` with `remove_diacritics 2`. Each run of Chinese characters is also written as its single characters and overlapping two-character pairs (`明天见` → `明 天 见 明天 天见`).
- **Query:** a 1-character Chinese term matches its character, and a 2-character term its pair. A longer term matches all of its pairs, and the matched rows are then checked with `instr()` for the exact substring. Other terms use `unicode61` with prefix matching.

Steps:

1. Add `memory_fts` to tenant-db, maintained in the commit batch, with the C105 tokenization, and create `tests/fixtures/search-tokenization.json` if M1b has not.
2. `GET /v2/memories/search?q=&chatKey=` runs `searchOwnerMemories` with the typed text and its embedding (computed by the API through `llm` `embed`; the query is user input, not message content).
3. The search screen is in M2e.

Acceptance:

- **db tier:** English, Malay (diacritics) and Chinese queries of 1, 2 and 3+ characters find their memories, and no query scans more than its chat's rows.

Commit: `Search memories by text`

### P3-06 Suggestion cache and outbox invalidation

Files: `packages/server/common/control-db/queries/suggestion-cache.ts`, `packages/server/common/suggest/{generate,target-key}.ts`, `packages/server/api/src/{routes/suggestions.ts,jobs/apply-outbox.ts}`, `packages/server/ingest-worker/src/pipeline/suggest.ts`.

P2-06's watermark is time only, and live windows run before history, so a message older than the watermark may still be waiting in an unprocessed history window; `not_processed` must also cover messages inside a chat's active or queued history runs. P3-05 labels cross-member speakers by role ("a participant in this chat", "a participant in another chat", `unknown`); add role-labelled cross-member eval cases and rerun `generate_suggestion` against its thresholds (paid, C92). `suggest` and `refine` jobs carry `group_id` but no `tenant_id`, so P3-03's group search answers them 403: give them an actor (the requesting device's user) when they are enqueued.

Steps:

1. **Target key:** `digest("suggestion_target.v1", { network, canonicalChatId, sourceMessageId })`. It has no actor or device, so every qualifying member shares one entry (C40, C42). The legacy key included the actor, and that is not carried over.
2. **Generation inside jobs:**
   - Window jobs generate the options for each newly replyable incoming target, for the job's funding group only (P2-06). Other groups get theirs on a read miss.
   - A `suggest` worker job regenerates a miss or a stale entry for one group. The requesting device streams the target and up to `SUGGEST_CONTEXT_MESSAGES` preceding messages, and the model can ask for more through context calls (P2-02).
   - Both use P3-05 context and one `generate_suggestion` call per target, which returns `SUGGESTION_OPTIONS` options (default 3, in `limits.ts` with a rationale; C104).
   - Each option is at most 4,000 characters (the legacy cap). Options must be distinct after case and whitespace folding. If fewer than `SUGGESTION_OPTIONS` valid options come back, store the valid ones in order and count the shortfall in the job summary and a metric; never pad. Zero valid options is `invalid_output`.
3. **Commit:** results add control-DB effects to the job's `complete` batch:
   - upsert `suggestion_cache` (group, target key, model and prompt revision, `access_epoch`, options, coverage, `generation` = the producing job id) as `INSERT … SELECT … WHERE` the group's `access_epoch` still equals the epoch the group search returned `AND NOT EXISTS` an `invalidated_memories` marker for any dependency; on conflict keep the larger `generation`
   - replace its `suggestion_dependencies` (owner tenant, chat key, memory id)
4. **Read:** `GET /v2/groups/{groupId}/suggestions/{targetKey}` is one control-DB query, authorized by membership plus assignment of the target chat (C45). It returns one of:
   - `ready` with `options` (each `{ text }`, in order), `generatedAt` and coverage
   - `pending` with a job id: a miss or stale entry enqueues `suggest`, idempotent on (group, target, epoch, revisions)
   - `not_replyable`, when no `replyable_targets` row exists for the target and the chat's watermark covers it
   - `not_processed`, when the watermark does not cover it yet
5. **Invalidation (target §5.5):**
   - The `apply_outbox` control job reads `pending_seq`, deletes cache rows whose dependencies match a superseded or invalidated memory, writes `invalidated_memories` markers, deletes the outbox rows in the tenant, then runs `DELETE FROM tenant_outbox_pending WHERE tenant_id = ? AND pending_seq = :readSeq` and re-enqueues itself if outbox rows remain.
   - `invalidated_memories` markers older than twice the longest lease are swept by the reaper.
   - Assignment and epoch effects already landed in P1-04.
   - The reaper re-enqueues `apply_outbox` for any tenant still marked pending.

Acceptance:

- **db tier:**
  - the newer job's generation wins over an older one finishing later
  - a commit whose search epoch is stale, or whose dependency was invalidated after the search, writes no cache row
  - a read with an old epoch is stale
  - a model or prompt revision change is a miss
  - two members of the same WhatsApp group chat, on different accounts, read the same row and the same options
  - a two-option result is stored without padding, and a zero-option result fails as `invalid_output`
- **scenario `tests/server/api/suggestion-invalidation.scenario.test.ts`** (a 5-group version runs in `e2e`):
  - 50 groups share memories from one owner, and one memory is edited
  - only the cache rows citing that memory disappear, and every other row survives
  - after `kill -9` between the tenant batch and the control batch, the reaper finishes the invalidation
- The phase exit scenario passes.

Commit: `Cache common suggestion options per target with targeted invalidation`

### P3-07 Refinement (magic wand)

Files: `packages/server/api/src/routes/refine.ts`, `packages/server/ingest-worker/src/pipeline/refine.ts`, `packages/server/common/llm/prompts/refine_suggestion.md`, `packages/common/contracts/{http,ws}/refine.ts`.

Steps:

1. `POST /v2/suggestions/refine` with `{ groupId, targetKey, draftRevision }` enqueues a `refine` worker job and returns its id.
   - The draft text and instruction are user content, so the device streams them to the job's worker in a `draft` frame (P2-02) over the job WebSocket (P2-03). The API never receives them.
2. The worker builds context with P3-05, calls `refine_suggestion` and returns `{ draftRevision, text }` to the requesting device only, over the same socket.
   - Nothing is cached or committed except usage.
   - The common options are never replaced ([suggest.md](../requirements/suggest.md), composer refinement). The wand revises the composer draft, whichever option it started from.
3. The device fills the composer only if the draft revision still matches. Sending stays explicit (C104).

Acceptance:

- **e2e with fake Fly and fake LLM:**
  - the result reaches only the requesting device
  - a stale draft revision is discarded by the client contract test
  - no cache row changes
- Record p50 and p95 end-to-end latency (fake Fly) in the ledger.
- Add `refine_suggestion` eval cases and record its baseline.

Commit: `Refine drafts through an isolated job`

### P3-09 Tenant write schema gate

P3-05b raised the tenant reader version to 4 while `oldestSchema` stays 1, so reads of older tenants keep working, but a commit to a tenant the fleet migrator has not yet upgraded fails with a raw SQL error (no such table) and retries until the migration lands, possibly spending attempts. Writes need the current schema; reads do not.

Files: `packages/server/common/tenant-db/pool.ts`, `packages/server/api/src/{routes/internal/claim.ts,commit/*,jobs/*}`.

Steps:

1. `TenantPool` distinguishes the read range (`oldestSchema ≤ S`) from the write requirement (`S ≥ writerVersion`): a write to an older tenant answers `schema_migrating` without opening a batch, and the caller answers 503 (claim and commit) or requeues (control jobs) without spending an attempt, after enqueueing that tenant's migration if none is queued.
2. The fleet migrator stays the only thing that migrates.

Acceptance: a db test where a v1 tenant gets a commit (503 `schema_migrating`, no attempt spent, migration enqueued), then succeeds after migration; reads of the v1 tenant still work; the step 7 gate.

Commit: `Wait for the current tenant schema before writing`

### P3-10 Context calls in suggestion jobs

P3-06 did not let `generate_suggestion` ask the device for more messages during a `suggest` job (target §4.2 "can ask for more through context calls"): the tool ids and a budget for it did not exist and the evals could not test it. P3-06 also checked control migration 0010's canonical-chat backfill only by hand.

Files: `packages/server/common/llm/{tasks.ts,prompts/generate_suggestion.md}`, `packages/server/ingest-worker/src/{pipeline/suggest.ts,context-calls.ts,limits.ts}`, `evals/**`, `tests/server/common/control-db/`.

Steps:

1. Give `generate_suggestion` the context tools (C32) through the gateway's tool loop and P2-02's `context-calls.ts`, with a per-target call budget in the worker's `limits.ts`; window jobs keep the window as context and may skip tools.
2. Add eval cases where the target needs an earlier message outside the streamed context, graded on whether the answer used it, and rerun `generate_suggestion` to its thresholds (paid, C92).
3. Add a db test for migration 0010's backfill: WhatsApp group chats get the shared canonical id, other chats keep their own key.

Acceptance: worker e2e where a suggestion uses a fetched earlier message and the call budget is respected; evals meet thresholds; the backfill test; the step 7 gate.

Commit: `Let suggestion jobs ask the device for earlier messages`

### P3-11 Usage accounting gaps

Added by the orchestrator, 2026-10-14, from the P2-12 follow-ups. A funded call that failed still costs money: ai-provider.md keeps the reserved cost when usage is unknown.

Files: `packages/server/api/src/jobs/embed-backfill.ts`, `packages/server/common/control-db/queries/history-status.ts`, `packages/server/common/control-db/queries/usage.ts`.

Steps:

1. **`embed_backfill`:** usage is recorded when the embed call fails (retryable or not) and when the tenant write after a successful embed fails. Each case is recorded once per lease generation, with the existing `max` upsert, so a retry does not double-count.
2. **History cost:** history status `costMicros` adds the reserved cost of rows whose usage is unknown; `costKnown` stays as it is.

Acceptance: db tests for an embed failure after a funded call, a tenant-write failure after a successful embed, and a history status with an unknown-usage row; the step 7 gate.

Commit: `Record usage for failed embeddings and reserved history cost`

### P3-12 Worker commit waits out a migration

Added by the orchestrator, 2026-10-14, from the P3-09 notes. A commit to a tenant that is mid-migration answers 503 `schema_migrating`. The worker's API client gives up after about 3 s (`API_RETRY_ATTEMPTS` 4, at most 2 s apart), and that is shorter than a migration may take.

Files: `packages/server/ingest-worker/src/**`, `packages/server/api/src/routes/internal/commit.ts` (only if it needs to send `Retry-After`).

Steps:

1. On a 503 `schema_migrating` from `commit`, the worker honours `Retry-After`. It keeps retrying, and heartbeating its lease, until the commit lands or a bound in `limits.ts` with a rationale is reached. If the lease is lost, it stops at once.
2. Other 503s keep the existing retry policy.

Acceptance: an e2e test where a tenant migration holds commits for longer than the old window. The job commits at attempt 1, without a duplicate batch. Use an injected clock or a short `Retry-After`, never wall-clock waits. The step 7 gate.

Commit: `Wait out tenant migrations before a worker commit`

### P3-13 Device change feed on the server (C120)

Added by the orchestrator, 2026-10-14 (C120). Server-side changes a device must act on reach it through one durable feed instead of per-feature timers. The device reads the feed (M7), and push only rings the doorbell (M4d).

Files: `packages/server/common/control-db/**` (migration, queries), `packages/server/api/src/**`, `packages/common/contracts/http/changes.ts`, `docs/architecture/target.md` (§1, §3 glossary, §5, §12).

Steps:

1. **Feed table:** a control-DB table of change entries per user: entry id (monotonic per user), a key such as `group:<id>:chats`, `group:<id>:entitlement`, `group:<id>:members` or `device:<id>:revoked`, a kind and ids only. Writing the same key again replaces the older entry, so a burst coalesces to one. Retention is bounded in `limits.ts`; entries older than the bound are swept by a scheduled control job.
2. **Writers:** the existing flows write feed entries in the same batch as their change, for every affected member: assignment added or removed (including Select All), entitlement changes, membership changes, group deletion, device revocation. Write in batches, not per row (AP-05). No group size cap (C19).
3. **Read:** `GET /v2/changes?after=<cursor>&limit=`, strict contract, `parseResponse`-ready kinds: `changes` (entries and the next cursor), `reset` (the cursor predates retention, so the device refreshes everything once). Authorized once per request. Each response is bounded by `limit`.
4. **Logs and metrics:** allowlisted fields only: counts, kinds, durations.

Acceptance:
- db tests: coalescing, a reader too far behind gets `reset`, and every writer above adds its entry in the same batch as its change.
- An e2e through the real API with 2 replicas: a change made through one replica is read through the other.
- The step 7 gate.

Commit: `Record device changes in a per-user feed`

### P3-14 Device revocation and group deletion

Added by the orchestrator, 2026-10-14. P3-13 found that nothing revokes a device or deletes a group, though the requirements name both: the owner deletes a group (identity-and-billing.md role table, tenancy-and-groups.md), and a revoked device is a required test case (identity-and-billing.md, notifications.md). Settings lists connections and devices (messenger.md). Paid-entitlement expiry and its 30-day disposal wait for live payments (C62) and are not part of this card.

Files: `packages/server/api/src/**`, `packages/server/common/control-db/**`, `packages/common/contracts/http/**`, `packages/client/messenger/src/features/{account,groups}/**`.

Steps:

1. **Revoke a device:** the user lists their devices and revokes any of them, including the current one.
   - Revocation sets `revoked_at`, ends that device's sessions and upload locks, and writes a `device_revoked` feed entry in the same batch.
   - A revoked device's requests answer as signed out.
   - Its relay registrations are revoked through M4b's path; until M4b lands, record the gap in the ledger.
2. **Delete a group (owner only):**
   - Deleting removes the group's assignments, memberships, invitations, suggestion cache rows and dependencies, and increments `access_epoch`, in batches bounded by `limits.ts`. Owner memory history is never touched.
   - It writes `group_members` and `group_chats` entries for every former member in the same batches.
   - Free groups stay local and are unaffected.
3. **App:** a devices list with revoke in Settings, and delete-group for the owner on the paid group screen, each behind a confirmation.

Acceptance:
- db and e2e tests through the real API: a revoked device's next request is signed out and its feed shows `device_revoked`; after a group is deleted, a former member's feed and group reads reflect it; a 50-member group deletes within its bounds; owner memories survive.
- App unit tests.
- The step 7 gate.

Commit: `Revoke devices and delete groups`

### P3-08 Cutover: delete `legacy/`

Steps:

1. Confirm that the app calls only `/v2` and `/api/auth`: `grep -rn "/v1/" packages/client/messenger/src` is empty.
2. Delete the terminal-binding protocol with `legacy/`: its contract, fixture, Go encoder and tests, and with them the `telephone.terminal-*.lp1` domains (C113). Any part that must survive moves to `telephone.computer.terminal-*.lp2` domains instead.
   Also delete `legacy/`, the legacy scripts in `package.json`, the `legacy/packages/*` workspace entry, every `tooling/legacy-files.json` entry whose file no longer exists, and the `legacy` exclusions in lint, tsconfig and knip and the legacy-consumer `knip.jsonc` ignores.
3. Keep `patches/@libsql%2Fclient@0.15.14.patch` while `@libsql/client` is pinned.
   - The slow tier's files go with `legacy/`. If the tier is then empty, also remove `test:slow`, the `slow` tier and C108's gate rule (P0-15, lifetime). Do not run the slow tier before deleting it.
4. Update `agents.md` §1 and every skill that still describes legacy shapes.
5. Re-run the P1-11, P2-09 and Phase 3 exit scenarios.

Acceptance: `bun run ci` is green and the three scenarios pass.

Commit: `Remove the v1 backend`

---

## Final UI track (C127)

Added by the orchestrator, 2026-10-17, after the owner approved mock-up v5. **Read [ui.md](../requirements/ui.md) and the screen files in `docs/requirements/ui-mockup/screens/` before any UI card.** The screens are the layout source of truth; ui.md holds the rules.

Rules for every UI card:
- Build from the UI-01 primitives only, with no one-off styling. iOS uses native Liquid Glass (`expo-glass-effect`) and native controls where `@expo/ui` has them. Android uses Material 3 / Material You (`@expo/ui` Jetpack Compose components, or views drawn from the UI-01 M3 tokens).
- Behaviour comes from the existing feature hooks and APIs. Do not change server behaviour in a UI card; a missing capability belongs to its server card.
- Tests: unit tests through components and hooks. No emulator, simulator or Maestro until UI-10 (C124).
- Every screen meets ui.md's accessibility rules: labels, 44pt targets, large text and reduced transparency.

### P3-17 Memory actions for the final UI

Files: `packages/server/api/src/**`, `packages/server/common/{control-db,tenant-db,memory}/**`, `packages/common/contracts/http/**`, `packages/client/messenger/src/features/memories/**` (API hooks only).

Steps:
1. **Memories for messages:** `POST /v2/memories/by-sources` takes up to `limits.ts` source message refs. It returns, per ref, the count and ids of the valid memories citing it, under the same authorization as memory reads: the owner's memories, plus memories shared through a workspace the caller belongs to.
2. **Delete one memory:** the owner only. It invalidates the memory with reason `user_deleted` and invalidates the caches that depend on it, through the existing invalidation machinery (M-invariants: immutable memories, invalidation, no hard delete of history).
3. **Clear a chat's memories:** the owner only. It invalidates every valid memory citing that chat, as a content-free control job in bounded batches.
4. TanStack hooks for all three in `features/memories`.

Acceptance: db and e2e tests for authorization (owner, workspace member, outsider), invalidation propagation to dependent caches, and 2,000 memories cleared in bounded batches; the step 7 gate.

Commit: `Add memory actions for the final UI`

### P3-18 Remember this

Files: `packages/server/{api,ingest-worker}/**`, `packages/server/common/{jobs,memory,llm}/**`, `CR/go/sync/**`, `packages/common/contracts/**`, `evals/**`.

Steps:
1. `POST /v2/memories/remember { chatRef, messageRef }` records a request. The device's sync service uploads that message's window with priority, and a remember hint asks the extractor to produce a memory citing that message (C22: content reaches the server only inside the worker job).
2. A finished request reports the new memory id; the app shows it under the message.
3. **Eval:** add cases for the remember hint and pass `bun run eval` thresholds (AP-18). The owner approved the paid eval run on 2026-10-17, with a cap of US$3 for this card; record every run in usage.md. The eval must also check:
   - that memories are actually created from many kinds of useful messages: plans and dates, recurring events, preferences and dietary rules, allergies and health notes, addresses and places, decisions, promises and to-dos, people and relationships, and money owed; in English, Chinese, Malay and code-switched text, including captions and replies;
   - recall: later reply suggestions and memory search use the remembered memory, cite it, and are judged useful.

Acceptance: an e2e from the request to a memory citing the message, with a fake model; the eval thresholds; the step 7 gate.

Commit: `Remember a message on request`

### M11 Pairing code in a Live Activity and an Android PiP window

Files: `packages/client/messenger/ios/**` (via config plugin), `packages/client/messenger/modules/connector-runtime/android/**`, `packages/client/messenger/app.config.ts`, `packages/common/contracts/native/**`.

Steps:
1. **iOS:** an ActivityKit Live Activity, a widget extension added by a config plugin and started in the foreground when the code is issued. It shows the code and one step line in the Dynamic Island (compact, minimal and expanded) and on the Lock Screen, and ends on linked, expiry or cancel. No PiP (research 2026-10-16T23-22-19).
2. **Android:** a text-only pairing activity with `supportsPictureInPicture`, auto-entering PiP when the user leaves for WhatsApp (API 31+), with an aspect ratio within 1:2.39–2.39:1. No buttons inside, since PiP takes no touch input. A notification is the fallback.
3. Generated platform calls start and end both. Never log the code or put it in a URL.

Acceptance: unit tests for the platform-call contract and the state machine (issued → linked, expired, cancelled); the config plugin output; device runs at UI-10.

Commit: `Show the pairing code while the user is in WhatsApp`

### UI-01 Final UI foundation

Files: `packages/client/messenger/src/ui/**` (new), `packages/client/messenger/app/_layout.tsx`, `packages/client/messenger/package.json`.

Steps:
1. **Tokens from ui.md:** the iOS system colours with the teal tint and the Android M3 tonal palette; the type scale (34/28/22/17/15/13/11); spacing; concentric radius helpers; no shadows. Expose them through one `useTheme()` that picks the platform.
2. **Primitives:** `GlassSurface` (expo-glass-effect on iOS 26, with Reduce Transparency honoured; a tonal surface on Android), `PrimaryButton` (the prominent glass capsule on iOS, the M3 filled button on Android), `GlassIconButton`, `SecondaryButton`, `ListGroup`/`ListRow` (inset grouped, no borders), `SectionHeader` (sentence case), `BottomSheet` (max-height, inner scroll), `ScrollEdge` (the bottom fade), `TabCarousel` (iOS 28pt text tabs with corner badges; M3 scrollable tabs on Android), `Badge`, `Avatar`, `NetworkBadge`, `Sparkle`, and `Icon` (Lucide via `lucide-react-native` on both platforms, from one semantic-name table; C128).
3. **Navigation shell:** expo-router stack without tabs. Floating top controls, glass on iOS and an M3 top app bar on Android.
4. Add exact versions of `@expo/ui` (the Expo 57 bundled version) and `lucide-react-native`.

Acceptance: unit tests for theme selection, radius maths, the reduced-transparency fallback and each primitive's accessibility props; the step 7 gate.

Commit: `Add the final UI foundation`

### UI-02 Chats and the workspace carousel

Files: `packages/client/messenger/app/{index,chats/index}.tsx`, `src/features/{chats,groups}/**`.

Steps:
1. The Chats screen from `Main.dc.html` / `AndroidChats.dc.html`:
   - avatar → Settings; Compose;
   - the tab carousel All plus workspaces, with unread badges and a final "+" → new workspace;
   - the search capsule → Search;
   - a full-bleed list with network badges.
2. Remove the free local groups (C125): local filters, their DB tables (migration) and screens. All Chats stays.
3. "Space" in all UI copy (C128), and Title Case titles.

Acceptance: unit tests for the carousel switching, the unread badge counts and the removal migration; the step 7 gate.

Commit: `Rebuild the chats screen with the workspace carousel`

### UI-03 Conversation

Files: `app/chats/[chatKey].tsx`, `src/features/{conversation,composer,media}/**`.

Steps:
1. The header from `Conversation.dc.html`: the avatar above a title capsule → chat settings; search → chat search.
2. Bubbles:
   - stacked bubbles with concentric corners;
   - full-width media with the time pill;
   - sender names;
   - the memory sparkle inside the bubble, top-right on the name line (P3-17 by-sources, fetched for visible rows only). Tapping it opens the C128 popover.
3. The inline suggestion card, aligned with the incoming side: a real reply row first when one exists (C128); the first suggestion beams into the composer, and the faded second one opens the reply sheet.
4. The composer: attach (photo, file, location from M8), field, wand, send. No mic. The U05 send states.

Acceptance: unit tests for corner selection, sparkle counts, the beam to the composer and the send-state rendering; the step 7 gate.

Commit: `Rebuild the conversation screen`

### UI-04 Reply sheet and long-press menu

Files: `src/features/{suggestions,conversation}/**`.

Steps:
1. The reply sheet from `Suggestions.dc.html`:
   - the lifted message above it;
   - max 55% height;
   - "already replied" first;
   - suggestions with memory-source chips;
   - the refine wand;
   - no blur.
2. The collapsed strip from `SuggestionsCollapsed.dc.html`: 2 lines, sparkle plus count.
3. The long-press menu from `LongPress.dc.html`: reactions, Reply, Forward, Copy, Message info, Remember this (P3-18), Delete for me, and a "Memories" section.

Acceptance: unit tests for sheet state transitions, collapse on scroll, composer filling (never auto-send) and the Remember this request state; the step 7 gate.

Commit: `Rebuild the reply sheet and long-press menu`

### UI-05 Search, chat search and memory sources

Files: `app/search/**`, `src/features/{search,memories}/**`.

Steps:
1. The search sheet from `Search.dc.html`: scope tabs, the sort menu, "View all" rows, recent searches, and memory results with owner and source chips.
2. Chat search (`ChatSearch.dc.html`) with the chat scope token.
3. Sources (`Sources.dc.html`), with delete for the user's own memory (P3-17).

Acceptance: unit tests for scope and sort, View all switching, chat scoping and delete confirmation; the step 7 gate.

Commit: `Rebuild search and memory sources`

### UI-06 Chat settings

Files: `app/chats/[chatKey]/settings.tsx` (new), `src/features/chat-settings/**` (new).

Steps:
1. `ChatSettings.dc.html`:
   - the header with Open in app (open the source app; open the chat directly where the network has a documented link);
   - media, links and docs from the local read model;
   - the memories count and Clear all memories (P3-17);
   - workspace and Remove from workspace (existing assignment API);
   - notifications and mute;
   - members.
2. Show only the source features the connector reports as supported; hide the rest.

Acceptance: unit tests for capability-gated rows and the confirmations; the step 7 gate.

Commit: `Add chat settings`

### UI-07 New workspace flow and plans

Files: `app/groups/new/**` (new routes), `src/features/groups/**`.

Steps:
1. Steps 0–4 from `NewWorkspace0–4.dc.html`:
   - the welcome;
   - choose chats with the A–Z index and Select all;
   - details with name and icon;
   - invite, with Skip in the top bar;
   - subscription.
2. All plans (`Plans.dc.html`), with placeholders. Billing is deferred (C62); Subscribe runs the existing pilot-grant creation.

Acceptance: unit tests for step navigation, selection with Select all, and creation through the existing operation; the step 7 gate.

Commit: `Rebuild the new workspace flow`

### UI-08 First run

Files: `app/(auth)/**`, `app/onboarding/**` (new), `src/features/{auth,connections,sync}/**`.

Steps:
1. FTUE01–11 and 05b–e from the screens:
   - Apple and Google sign-in (P3-16);
   - how it works;
   - about you;
   - link your chat apps ("+ Link");
   - WhatsApp linking in stages, with the M11 Live Activity / PiP;
   - Instagram and Messenger linking;
   - importing history (M10 coverage);
   - notification permission;
   - first workspace;
   - done.
2. The strict FTUE grid and type scale.

Acceptance: unit tests for the flow state machine, the WhatsApp stages (number → code → waiting → linked, expiry, new code) and the permission step; the step 7 gate.

Commit: `Rebuild the first run`

### UI-09 Settings

Files: `app/settings/**`, `src/features/{account,connections,push}/**` (screens only).

Steps:
1. `Settings.dc.html`:
   - the profile ("Signed in with Apple/Google");
   - linked apps with unlink (M10);
   - devices with revoke;
   - the notification preview switch (per device, C123);
   - workspaces;
   - cached media with Clear (M10);
   - Delete account confirmed with the provider (P3-16).

Acceptance: unit tests for each row's action and its confirmation; the step 7 gate.

Commit: `Rebuild settings`

### UI-11 Brand assets: app icon, splash, logo

Files: `packages/client/messenger/assets/brand/**` (the owner's `mark.svg` and `lockup.svg`), `packages/client/messenger/app.config.ts` (icon and splash only), `src/ui/components/Logo.tsx` (new).

Steps:
1. **App icon** from `mark.svg`: an iOS 1024 icon, with the iOS 26 layered icon if Expo 57 supports it; an Android adaptive icon (foreground mark, light background, monochrome layer); generated PNGs committed, with the script that made them.
2. **Splash** with the mark, on the platform background.
3. **A `Logo` primitive:** the mark and the lockup as react-native-svg components, used on the FTUE welcome screen in place of the mock's placeholder.

Acceptance: unit tests for the Logo primitive's accessibility label; app.config output carries the icon and splash paths; the step 7 gate.

Commit: `Add the brand icon, splash and logo`

### P3-19 Native store billing (C129)

Files: `packages/server/api/src/**` (billing routes and webhooks), `packages/server/common/control-db/**` (subscriptions, entitlements), `packages/common/contracts/http/**`, `packages/client/messenger/src/features/{billing,groups}/**`.

Steps:
1. **Server:**
   - verify App Store transactions (App Store Server API, signed JWS) and Google Play purchases (Play Developer API);
   - App Store Server Notifications v2 and Play Real-time Developer Notifications update a subscription row;
   - entitlements follow the existing Space entitlement model (pause on lapse, 30-day recovery, C38/C49);
   - key fetchers and clocks are injected, and tests use fake signed payloads.
2. **App:** the Subscription and Plans screens (UI-07) buy through the native store (an exact-version Expo-compatible IAP library), then send the transaction to the server; restore purchases; product ids from config.
3. **Owner inputs:** App Store Connect products (needs the Apple Developer Program), a Play Console account with products, a Play Developer API service account, and the App Store Server API key. Placeholders until then.

Acceptance: db and e2e tests with fake signed App Store and Play payloads (purchase, renewal, lapse, refund, restore) and entitlement transitions; the step 7 gate.

Commit: `Bill Spaces through the App Store and Google Play`

### P4-01 Fly.io deployment readiness (C129)

Files: `deploy/**` (new), `packages/server/*/fly.toml` or `deploy/fly/*.toml`, `.github/workflows/deploy.yml`, `docs/architecture/target.md` §11 (only if it disagrees), a runbook under `docs/research/` or `deploy/README.md`.

Steps:
1. Fly configs for the API (2 replicas), the notification relay and the ingest worker machine pool (one machine per job, recreated before reuse; C96/C103), using the existing Dockerfile targets, the region `sin`, health checks and concurrency.
2. A secrets manifest: every Env key per app, where it comes from, and who supplies it. No values.
3. A Turso remote database plan for control-db, tenant DBs and the relay registration store.
4. A deploy workflow file (not pushed, publication unauthorized) and a step-by-step runbook from an empty Fly org to a running stack, including rollback.
5. No provisioning, no `fly` commands that create resources, and no spend (C70/C73).

Acceptance: `fly config validate`-style checks offline where the CLI allows them, or a schema test; a test that every Env key has a manifest entry; the step 7 gate.

Commit: `Prepare the Fly.io deployment`

### P4-02 Staging notification relay on Fly (C133)

Added by the orchestrator, 2026-10-17, from the owner's request for a stable staging environment (C133). Staging mirrors production's shape in its own apps and databases; production stays deferred.

Files: `deploy/staging/**` (new: Fly configs or overlays named `telephone-computer-staging-*`, a staging runbook), `scripts/deploy-staging.ts` and helpers (new), `tests/deploy/**`, `.env.example` and `deploy/secrets.md` only if a key is added.

Steps:
1. Staging Fly configs for the three apps (`telephone-computer-staging-api`, `-relay`, `-workers`), region `sin`, derived from `deploy/fly/*.toml` so the two cannot drift (a test compares them apart from names, origins and Sentry environment).
2. `scripts/deploy-staging.ts`: idempotent steps (create app if missing, create the staging Turso database if missing, set secrets from `.secrets/staging/`, deploy at a given commit, check health), each printing what it will do first. It generates the secrets the manifest marks `generated` into `.secrets/staging/` with owner-only file modes and never prints a value. It refuses to touch any app or database whose name does not start with `telephone-computer-staging`.
3. The relay: a Turso database `telephone-computer-staging-relay` in group `telephone-computer`, the FCM service account from `.secrets/`, and its signing keys. The orchestrator runs the account-touching steps with the owner's logins, after reviewing the script.
4. Check: `/health` over HTTPS on both machines, a registration round trip from a script, and the relay's public origin reachable from outside Fly.

Acceptance: the deploy tests; a dry run listing every step; the relay healthy on staging with the round trip passing; the step 7 gate. Ledger lines record the app names, the commit deployed and the monthly cost read from Fly.

Commit: `Deploy the notification relay to staging`

### P4-03 Staging API, workers and databases on Fly (C133)

Deps: P4-02.

Files: as P4-02, plus `packages/server/api/src/**` only for an optional LLM budget setting.

Steps:
1. The control database `telephone-computer-staging-control` and the tenant group token (a group-scoped Platform API token with the six permissions in `deploy/turso.md`; if the CLI cannot scope it, the owner creates it in the dashboard and puts it in `.secrets/staging/`).
2. The worker image built on Fly's remote builder and pinned by digest; a deploy token scoped to the staging worker app (`fly tokens create deploy`) as `FLY_API_TOKEN`.
3. The API with 2 machines: Google client ids, the owner's OpenAI key for the API and the workers (C133), the push capability key shared with the staging relay, the relay's private URL, migrations through the release command.
4. An optional `LLM_BUDGET_USD` (or the existing spend guard's equivalent) that stops new paid LLM work at the cap when set; staging leaves it unset (C133).
5. Check: `/health` and `/ready`, a worker machine created and recreated for a job (`fly-replay` reaching it), the private network between API, relay and workers, and the machines' region.

Acceptance: a staging smoke run (health, a fake-signed job round trip through a real worker machine with a fake LLM key path disabled in staging, or the closest real check without spending more than a few cents); `docs/plans/usage.md` rows for any paid call; the step 7 gate.

Commit: `Deploy the API, workers and databases to staging`

### P4-04 Staging app build and the real backfill run (C133)

Deps: P4-03.

Steps:
1. An owner APK build for staging: the staging API and relay origins instead of `adb reverse`, Google sign-in, pilot grants on (`scripts/grant-pilot.ts` against the staging control database).
2. The owner's run on the emulator and later a real device: first run to a suggestion, with full history backfill. Record the setup summaries, the import timings, memory counts and the OpenAI cost in the ledger and `usage.md`.
3. Owner step: attach the real device once the UI and sync work is built (NU track, FT-09).

Acceptance: the owner's run on staging; the numbers recorded.

Commit: `Build the app for staging`

### M12 Platform policy safeguards (C130)

Files: `CR/go/{mobile,sync,localmatrix}/**`, `packages/client/messenger/src/features/{connections,composer,sync}/**` (logic and states only).

Steps:
1. Check and pin the bridge settings: `send_presence_on_typing`, typing indicators, `request_full_sync` and `backwards_on_demand` off for WhatsApp; bounded Meta backfill. Tests fail if any flips.
2. Send pacing: one chat at a time, no bulk or scheduled sends, through a send gate in the runtime with limits in `limits.ts`.
3. Rate limits and bans: back off on a WhatsApp rate-limit error and report a waiting state. On `TemporaryBan` or a Meta checkpoint, stop sends and sync for that account, report a clear state to the app, and never re-pair automatically.
4. Upkeep: when an account has had no data for 12 days, report "open WhatsApp on your phone"; the app shows it on the account row.

Acceptance: Go tests for each flag, the send gate, rate-limit backoff, ban stop and the upkeep state; TS tests for the app states; the step 7 gate.

Commit: `Add platform policy safeguards`

### M13 Data the final UI needs

Added by the orchestrator, 2026-10-17, from the UI-02 and UI-09 reports: the screens are built, but these fields have no source yet.

Files: `CR/go/{readmodel,mobile}/**`, `packages/common/contracts/{native,http}/**`, `packages/server/api/src/**` (profile and devices only), `packages/client/messenger/src/features/{chats,account,connections}/**` (hooks only).

Steps:
1. **Read model:** `ChatSummary` carries the chat kind (direct or group) and the newest message's sender label, replacing UI-02's label heuristic. Add the group member count for the conversation header (UI-03 shows it only when known). Add a muted-chat count, and mute state per chat.
2. **Bridge:** the cached-media size before Clear; linked-account display fields (the WhatsApp phone, the Instagram handle, the Messenger name).
3. **Server:** a profile display name (`GET/PATCH /v2/me` name; set by About You, prefilled from Google or the Apple first sign-in); devices list the model and last active time.
4. **From P3-18:** add a `remember` kind to the device `sync_queue` CHECK (a localmatrix upgrade) and drop the `remember:`-prefixed `window` rows mapping in `queue.go`.
5. **From UI-05:** a native message lookup by id (Sources pages the timeline today) and a local recent-searches table (session-only today).
5. **From M12:** show `useAccountStatuses`/`accountNotice` (waiting, restricted, needs primary phone) on the Settings linked-app rows and the Chats notices.
6. Wire them into the existing UI-02 and UI-09 rows: the sender prefix, the muted chats row, the storage size, linked-account subtitles, the profile name, and device details. Wire About You (UI-08, `features/auth/profile.ts`, held in memory today) to save the name and photo through the profile API.

Acceptance: Go, db and TS tests for each field; the step 7 gate.

Commit: `Fill in the data the final UI shows`

### P3-20 Memory search for the triage screen

Added by the orchestrator, 2026-10-17, from UI-05: the memory API is per chat, so Search fans out over the 12 most recent chats and cannot show memories shared by other Space members.

Files: `packages/server/api/src/**` (memory search and reads), `packages/server/common/{memory,tenant-db}/**`, `packages/common/contracts/http/**`, `packages/client/messenger/src/features/{search,memories}/**` (hooks).

Steps:
1. One memory search across all the caller's chats plus memories shared through their Spaces. Bounded fan-out over members as P3-17 does, ranked, paginated, with coverage reported. Each result carries the owner's display name, the chat, the Space and supersession links.
2. `GET /v2/memories/{id}` with citations, authorized like reads. A remember request for a message that already has a valid memory returns that memory (`already_remembered`) instead of making a second one (P3-18 makes a second one today). Also return each memory's text, owner name and Space in the `POST /v2/memories/by-sources` items (P3-17 returns ids only), so UI-03's sparkle popover can drop its owner-list scan (`useOwnedTexts`, `MEMORY_TEXT_SCAN_MAX`).
3. Switch UI-05's Search and Sources to these, dropping the 12-chat fan-out and the cache-only Sources lookup.

Acceptance: db and e2e tests for authorization (own, shared, outsider), ranking, pagination and coverage; the step 7 gate.

Commit: `Search memories across chats and Spaces`

### P3-21 Space invite links and icons

Added by the orchestrator, 2026-10-17, from UI-07: the flow's invite link and the suggested-contact Invite button keep state but send nothing (invitations are email-bound), and the chosen Space icon is not stored.

Files: `packages/server/api/src/**` (groups and invitations), `packages/server/common/control-db/**`, `packages/common/contracts/http/**`, `packages/client/messenger/src/features/groups/**` (hooks, and wiring the UI-07 controls).

Steps:
1. **Invite links:** an owner or admin creates a revocable, expiring Space invite link (an opaque token, hashed at rest, a usage cap in `limits.ts`). Joining by link follows the existing join path and membership rules. Share it through the system share sheet.
2. **Suggested-contact invites** send through the link (the share sheet prefilled), not email, since the server knows no contact addresses.
3. **Space icon:** store a small icon choice (a preset glyph and colour, or an uploaded image bounded in size) on the group, readable by members.
4. Wire UI-07's invite step and Space screen to these.

Acceptance: db and e2e tests for link create, join, expiry, revoke and the cap, and for icon set and read by members; the step 7 gate.

Commit: `Add Space invite links and icons`

### M14 Source chat features for chat settings

Added by the orchestrator, 2026-10-17, from UI-06: chat settings hides every row whose data the phone lacks. The owner asked for "all the features supportable by the linked app".

Files: `CR/go/{readmodel,mobile}/**`, `packages/common/contracts/native/**`, `packages/client/messenger/src/features/chat-settings/**` (pass the data into the existing gated rows).

Steps:
1. **Source features per chat** from bridgev2 room features and the connector's group info: description, the disappearing-messages timer, encryption, the caller's group permissions, invite link (when admin), leave, report. Fill UI-06's `SourceFeatures`, so its gated rows and confirmations appear. Actions go through the connector, and each one is pinned by a test.
2. **A media, links and docs gallery query** over the local read model, with counts and thumbnails, plus a gallery screen.
3. **Starred messages,** where the source supports them.
4. **The members list** for group chats, with names under C122 and roles.
5. **From UI-04:** message reactions, forward, delete for me, and message info (delivery and read receipts) where the source supports them, so the long-press menu can show them. Suggestion options carry their memory sources (an API change to the suggestion response) for the reply sheet's source chips.

Acceptance: Go tests through the fake WhatsApp server for each feature and action; TS tests for the rows; the step 7 gate.

Commit: `Show each chat app's features in chat settings`

### M15 Send on Instagram and Messenger

Added by the orchestrator, 2026-10-17, from UI-04: the composer only sends on WhatsApp (`useComposer`: `sends = chat.network === "whatsapp"`, since M2c), so Instagram and Messenger chats are read-only in the app. That is a gap for the core networks.

Files: `CR/go/{mobile,localmatrix}/**`, `packages/client/messenger/src/features/composer/**`, `packages/common/contracts/native/**`.

Steps:
1. Prove the runtime's send path for Messenger and Instagram: text, reply-to, and attachments within each network's room features (M8 gating), through mautrix-meta's own outgoing conversion. Echo reconciliation by command id. The M12 send gate and policy apply.
2. Replace the WhatsApp-only rule with a capability from the runtime (per account and chat), so the composer, Reply and the reply sheet follow what each network supports.
3. Messenger stays gated in first run until the owner's Meta check (UI-08); the composer still follows capability.

Acceptance: Go tests driving mautrix-meta's outgoing conversion for text, reply and an image on Messenger and Instagram, with echo binding; TS tests for capability-driven composer states; the step 7 gate. Real-account sends are checked in UI-10.

Commit: `Send on Instagram and Messenger`

### P3-22 Billing follow-ups

Added by the orchestrator, 2026-10-17, from the P3-19 review.

Steps:
1. **Resubscribe:** a paused Space's screen offers "Resubscribe", which buys through the store with the Space's `groupId`, so a Google Play replacement funds the paused Space instead of creating a new one (Apple's renewal chain already restores it).
2. **Account deletion:** where Google allows it, revoke or cancel the Play subscription through the Developer API; for Apple (users manage their own subscriptions), tell the user in the deletion confirmation to cancel in Settings.
3. **Product decision (owner, at pricing time):** one Apple ID can hold one active subscription per subscription group, so funding several Spaces from one account needs a plan design (per-Space products, or a multi-Space tier).

Acceptance: db/e2e tests for resubscribe-with-groupId and the deletion path; the step 7 gate.

Commit: `Resubscribe paused Spaces and close store subscriptions on deletion`

### UI-10 Final UI flows and milestone device run

Steps:
1. Rewrite the Maestro flows once against the final UI: sign-in via the fake provider in the e2e stack, linking with the fake source, chats, conversation, reply, search, workspace creation and settings.
2. The milestone run, on the Android emulator and the iOS Simulator (or the devices the owner provides):
   - the flows;
   - M4b/M4d/M9 notification timings;
   - M11 on device;
   - the owner's real-WhatsApp tunnel run (C121) and the Meta account checks.
3. **Owner run budget (2026-10-17):** the owner approved up to US$10 of OpenAI spend for the real-WhatsApp run, importing full history, and every call is logged in usage.md. This is a one-off validation authorization under C92, temporary until pricing is set properly. It is not a product pricing or import-scope decision.

4. Delete the UI-01 catalogue route (`app/ui-catalogue.tsx`, `src/ui/catalogue/`) once every primitive has a screen consumer, and remove the old `useGlass`.

Acceptance: the flows pass on both platforms 3 times in a row, with the output in the ledger; the owner steps recorded.

Commit: `Rewrite the mobile flows for the final UI`

## First-run reliability track (C131)

Added by the orchestrator, 2026-10-17, after the owner's milestone run found an empty chat list (zero-value WhatsApp settings), a phone never registered as a device, and a Space shown as getting ready for minutes. **Read target §10 "Setup checklist (C131)" before any FT card.** The owner asked for these cards to run in parallel with the remaining work where files allow, so each card names the files it owns. A card that needs a file another running card owns waits for it, or asks the orchestrator.

Rules for every FT card:
- No setup step may depend on another step's side effect having happened; it checks its fact and runs its own idempotent `ensure`.
- Every wait has a budget in `limits.ts` (TS) or `limits.go` (Go) with a rationale, and an exit: a reason code and a fix the person can take.
- Each card adds its own cases to the first-run scenario (FT-02) for the faults it fixes. A case lands green with the card that makes it pass, never as a skipped or expected failure.
- Paths: `src/` and `app/` are under `packages/client/messenger/`; `CR` is the connector runtime, as elsewhere in this plan.
- Logs and the setup summary are content-free: fact ids, states, counts, reason codes and durations only.

### FT-01 Connector settings from upstream defaults

Files: `CR/go/mobile/{runtime.go,platform_policy.go,platform_policy_test.go,whatsapp_config_test.go}` and a new `CR/go/mobile/connector_config*.go`.

Steps:
1. Build the WhatsApp connector's `Config` by unmarshalling upstream's embedded `ExampleConfig` (`go.mau.fi/mautrix-whatsapp/pkg/connector`, `config.go:25`) before the platform policy (C130) and the app's own fields. Do the same for mautrix-meta's connector config, and build bridgev2's `BridgeConfig` from bridgev2's shipped defaults where the library exposes them, then the app's fields (permissions, command prefix, split portals) and the backfill policy.
2. A golden test per connector: the effective config, compared field by field with upstream's defaults, may differ only on a reviewed override list kept in the test, each with its reason (C130 policy, local Matrix, app identity). A new upstream field, or an override missing from the list, fails the test.
3. Keep the hotfix's values (commit `9b1ad216`) as overrides or defaults, whichever upstream already gives.

Acceptance: the golden tests; `whatsapp_history_sync_test.go` still passes; the step 7 gate for the Go packages touched.

Commit: `Build connector settings from upstream defaults`

### FT-02 First-run scenario harness

Files: `tests/scenario/first-run/**`, `tests/support/**` (additions only), and Go test-only files under `CR/go/mobile/*_test.go` or a test helper command under `CR/go/cmd/` if the harness needs one.

Steps:
1. A `.scenario` test of the first run, without an emulator: the messenger core (Go runtime) against the fake WhatsApp server, the real local API stack used by the e2e flows (file tenants, the fake sign-in provider, a fake LLM in the ingest worker), and the app's TS modules where they hold logic (no React rendering). It drives: sign in → link WhatsApp by pairing code → a realistic history sync (at least 300 conversations and 50,000 messages, in several payloads, with progress) → chats in the read model → create a Space with Select All (pilot grant) → device and chats registered → Space active → a history run makes progress → the first suggestion for a replyable message is ready.
2. Each step asserts its outcome within its budget on an injected clock, and the run records time to chats, time to Space active and time to first suggestion as metrics (not gated).
3. A fault-injection API for the harness: kill and restart the Go runtime at a named step, kill -9 and restart the API, fail or time out a named API route N times, refuse push, take the network away and give it back, revoke the device, start with a stale session in the keychain. FT-01 and FT-03 to FT-09 add their cases on top of it.
4. Whatever today's code already passes lands green now; the cases later cards fix are added by those cards.

Acceptance: the golden path passes from a clean state three times in a row; the harness runs under `bun run test:scenario`; the step 7 gate.

Commit: `Add the first-run scenario harness`

### FT-03 Setup checklist in the sync service

Files: `CR/go/sync/**`, `CR/go/mobile/sync.go`, `CR/go/mobile/setup*.go` (new), `packages/common/contracts/native/**` and the generated bridge (`bun scripts/gen-native.ts`), the native modules' generated dispatch only.

Steps:
1. The native contract first, in its own commit so FT-04, FT-06 and FT-08 can build on it: `readSetupStatus()` returns every fact with its state (`done`, `working`, `needs_user`, `failing`), reason code, since, budget and counts; a `setupStatusChanged` event; `reportSetupFact({ fact, state, code?, counts? })` for the facts the app owns (push registered, Space active, first suggestion ready).
2. The checklist table in the sync service's database and one reconciler that runs every fact's `ensure` on each trigger (start, Resume, foreground, sign-in, link, connector change events, network back from a platform call, the end of any `ensure`), with bounded backoff for failing facts and no polling.
3. Device registered moves into the sync service: `POST /v2/devices` with the installation id (read natively, as startSync reads the session) right after sign-in, with the revoked-installation handling the app has today (`registerDevice` in `src/features/groups/registration.ts`). `device_registration_required` re-runs this fact instead of halting; `unauthenticated` turns signed in to `needs_user`; `upgrade_required` is `needs_user` with "update the app". No answer halts the service until a hint.
4. History received from the messenger core: conversations received from the history sync, chats created, messages loaded, and the phase (waiting for the phone, receiving, creating chats, done), from the history sync notifications and the connector's tables.
5. Chats registered and sync running as facts over the existing queue code. Parking for `not_entitled` stays, but a Space change reported into the checklist ends it at once.
6. The job socket read gets a deadline (`go/sync/session.go`), with a reason code when it ends.
7. Fault cases in FT-02: device revoked mid-run, `device_registration_required` on the first upload, the runtime killed at each fact, the network taken away during history.

Acceptance: Go tests for each fact's `ensure`, the reconciler (a missing fact repaired on every trigger, an already-true fact costing no request) and no halting answers; the FT-02 cases above; the step 7 gate.

Commit: `Keep a setup checklist in the sync service`

### FT-04 The app on the checklist

Deps: FT-03 (the contract commit).

Files: `src/features/{auth,sync,push}/**`, `src/features/groups/registration.ts`, `src/db/migrations.ts` (local DB version 6, after FT-05's 5), `app/onboarding/**`, `app/_layout.tsx`.

Steps:
1. A `useSetupStatus` hook over `readSetupStatus` and its event. Remove the chained device registration from the app: `registerDeviceAtStart` (hotfix `462e4505`) and the `device_registration_required` fallback in `registration.ts` go, because the sync service owns the fact.
2. Report the app's facts: push registration's result (not dropped any more; ensure runs again whenever device registered turns `done`), the Space's status from the API and the change feed, and the first suggestion ready.
3. First-run progress in the local DB (version 6): the current step and the steps done. The entry gate reads it instead of deriving completion from "a chat app is linked", so a killed app resumes on the same screen, and How It Works, About You, Importing, Notifications and First Space are not skipped. The About You name draft is kept until saved.
4. Fault cases in FT-02: the app killed after linking, after Notifications, and during First Space; push refused.

Acceptance: unit tests through the hooks and the gate; the FT-02 cases; the step 7 gate with `typecheck:mobile`.

Commit: `Drive the first run from the setup checklist`

### FT-05 One-request Space creation

Files: `packages/server/api/src/routes/groups.ts`, `packages/server/common/control-db/queries/{groups,group-provisioning}.ts`, `packages/common/contracts/http/**` (groups only), `src/features/groups/{creation,space-creation,draft,requests}.ts`, `src/features/groups/hooks/useSubscribe.ts`, `src/db/migrations.ts` (local DB version 5).

Steps:
1. `POST /v2/groups` takes the initial selection: Select All, or chat refs the app registers first. The Space is created with its selection in one batch, idempotent on the operation id, so a retry never makes a second Space and a kill never leaves a Space without its chats.
2. The route waits up to a budget (`SPACE_READY_WAIT_MS`, a few seconds) for the tenant provisioning job it enqueued on its own replica, and answers with the Space already active when it finished; otherwise the change feed brings it, as now.
3. The app keeps the draft (selection, name, icon, invites) with the operation id in the local DB until each follow-up (icon, invites, invite link) is confirmed, and resumes them after a kill. The Subscribing spinner gets its budget and exit.
4. Fault cases in FT-02: the app killed before and after the create answer; the API killed during provisioning.

Acceptance: db and e2e tests for create-with-selection, idempotent retry and the ready wait; unit tests for the resumable draft; the FT-02 cases; the step 7 gate.

Commit: `Create a Space with its chats in one request`

### FT-06 Phone-import and memory-progress models

Deps: FT-03, FT-04.

Changed by the orchestrator, 2026-10-17, with the native UI session: the screens are drawn by NU-12 (Importing Chats, FTUE11) and NU-11 (the Space screen) with native components (C132); this card gives them the data only.

Files: `src/features/sync/{import-progress.ts,api.ts}` and new model files beside them; no screen or component files.

Steps:
1. A phone-import model from FT-04's `useSetupStatus`, fact `history_received`: per linked app, conversations received, chats ready, messages loaded, the phase (waiting for the phone, receiving, creating chats, done), and a stuck state with its reason and fix ("Keep WhatsApp open on your phone and connected") past the history budget. It never waits on a Space or the server.
2. A memory-progress model from the existing import coverage, per Space: messages read of messages found, for the Space screen and FTUE11 (only when a Space was created).
3. Hooks for both, with the copy as data (ui.md §3.11 C131 lines), for NU-11 and NU-12 to render.

Acceptance: unit tests through the models and hooks for each phase, the stuck state, and the memory progress with and without a Space; the step 7 gate with `typecheck:mobile`.

Commit: `Add the phone-import and memory-progress models`

### FT-07 Every wait has a deadline

Files: `src/api/client.ts`, `src/features/auth/screens/WelcomeScreen.tsx`, `src/features/connections/{whatsapp-login.ts,whatsapp-stages.ts,whatsapp-stage-hook.ts,components/**}`, `src/features/suggestions/{slot.ts,api.ts}`, `src/features/chats/components/ChatsView.tsx`, `src/limits.ts`, `CR/go/mobile/runtime.go` (the pairing functions only).

Steps:
1. Every API request carries `AbortSignal.timeout` (sign-in and `POST /v2/groups` have none today); a timeout is a reason code, not a hang.
2. WhatsApp pairing: each step that waits for the connector has a deadline in Go and in TS; the relinking refusal gets its own code and text ("Unlink WhatsApp first"), not "could not start". The code countdown reaching zero ends the attempt.
3. Suggestions: "Preparing suggestions…" and "Reading suggestions…" end at their budget with a retry; `not_processed` refreshes when the sync service reports progress for the chat.
4. A stuck state reports a content-free `setup.stuck` error (step, reason code, duration) to Sentry.

Acceptance: unit tests for each deadline and exit on an injected clock; Go tests for the pairing deadline; the step 7 gate with `typecheck:mobile`.

Commit: `Give every first-run wait a deadline and an exit`

### FT-08 Setup summary on the server

Deps: FT-03.

Files: `packages/server/common/control-db/migrations/0022-*`, `packages/server/common/control-db/queries/devices.ts`, `packages/server/api/src/routes/devices.ts`, `packages/common/contracts/http/**` (devices only), `CR/go/sync/setup_summary.go` (new).

Steps:
1. `PUT /v2/devices/self/setup` takes the setup summary: fact ids, states, reason codes, counts and durations only, validated strictly, at most one write per device per `SETUP_SUMMARY_MIN_INTERVAL_MS`. It is stored with the device row (control-DB migration 0022) and listed in a content-free operator view (a script under `scripts/`, not a public route).
2. The sync service sends it when a fact changes state, coalesced to that interval.

Acceptance: db tests for validation, the rate bound and the device scoping; a Go test that a state change sends one summary; the step 7 gate.

Commit: `Keep each device's setup summary on the server`

### FT-10 Per-Space memory progress

Added by the orchestrator, 2026-10-17, from FT-06: the memory-progress model shows the phone's total reading for every active Space, because import coverage is read per connection only. That is narrower than ui.md's "how many of the Space's messages have been read" (AP-23), so it is recorded here.

Deps: FT-06.

Files: `CR/go/sync/coverage.go`, `CR/go/mobile/sync.go`, `packages/common/contracts/native/**` (coverage only), `src/features/sync/{coverage.ts,memory-progress.ts,progress.ts}`.

Steps:
1. The sync service reports import coverage per chat key (messages found, read, failed), paginated, beside today's per-connection total.
   It counts every planned message once, whichever path carries it: live windows (chats with at most `LiveWindowMaxMessages` pending) as well as history runs. Today coverage sums only history runs, so a person with only small chats never sees progress (FT-02 finding).
2. The memory-progress model filters it by the Space's selection: every chat for Select All, otherwise the Space's chat keys from its selection read. Device and server derive the same chat key (target §3).
3. `useSpaceMemoryProgress` takes the Space's id and shows that Space's share; FTUE11 keeps the phone total for the Space just created.

Acceptance: Go tests for per-chat coverage, its pagination and a chat under the live-window threshold; unit tests for the filter with Select All, an explicit selection and two Spaces; a small-history first-run scenario case (20 chats of about 50 messages) where memory progress moves; the step 7 gate.

Commit: `Show each Space's own memory progress`

### FT-09 First-run milestone flow

Deps: FT-04, FT-05, FT-06, FT-07, NU-11 and NU-12 (they draw the first-run states this flow checks).

Steps:
1. A Maestro first-run flow on the emulator against the e2e stack and the fake source build (UI-10): sign in, link, Importing Chats with phone progress, Notifications, First Space with Select All, Space active, chats listed, a suggestion. Run it at each milestone (C124).
2. Then the owner's real-account run (UI-10).

Acceptance: the flow passes twice in a row on the emulator; the owner's run.

Commit: `Add the first-run milestone flow`

### FT-11 Repair the connector runtime's tagged Go tests

Added by the orchestrator, 2026-10-19, from DR-13: since `e9d74e05` the `fakeconnector`-tagged tests in `modules/connector-runtime/go/mobile` did not compile (a duplicate `nextLoginStep`), so their failures were hidden. With the duplicate removed (DR-13), six fail on main with tags `sqlite_fts5 fakeconnector`: TestGalleryShelvesOfAWhatsAppChatCountPhotosLinksAndFiles, TestInviteLinkComesFromTheSourceForAnAdminAndNeverForAMemberOrADirectChat, TestLeaveGroupGoesToTheSourceUnderThePolicyAndTheGate, TestMembersOfAGroupComeFromTheBridgesRoomWithAdminsFirst, TestWhatsAppConfigDiffersFromUpstreamOnlyByReviewedOverrides, TestWhatsAppGroupFeaturesFollowWhatTheBridgeSavedOfTheGroup; with `fakeconnector` alone, TestFakeConnectorMutesAChatAndLogsOutOnTaggedSends also fails (a muted chat still notifies).

Steps: for each failure, decide whether the test or the code is wrong (a muted chat that notifies, or a WhatsApp config override that was never reviewed, is a product bug, not a test to loosen), fix it, and keep the tagged tests compiling in CI (`bun run test:go` or the Go gate runs them with the tags). Never loosen an assertion to pass.

Acceptance: `go test -tags "sqlite_fts5 fakeconnector" ./mobile` and `go test -tags fakeconnector ./mobile` pass; `build-mobile.sh --fake-connector` runs without `--skip-tests`.

Commit: `Repair the connector runtime's tagged tests`

### FT-12 ArkType predicate names stay unique in release bundles

Added by the orchestrator, 2026-10-20, from DR-21: ArkType registers compiled predicates by function name and numbers repeats; in debug builds Fast Refresh's `_c` names collided and replaced `MemoryContent`'s predicate, so every memory answer failed to parse. A minified release bundle renames functions too. Steps: build the app's production JS bundle (`expo export:embed` as the e2e build does), and prove with a test over that bundle (or ArkType's registry at runtime) that every contract the client parses keeps its own predicate; if names can collide, give the contracts a collision-proof registration (for example named scopes) and fix the one app-side `StoredChoices` callback.

Commit: `Keep contract predicates distinct in release bundles`

### FT-13 A stale session answers 401, not 500

Added by the orchestrator, 2026-10-20, from DR-21 and DR-20: with an old session cookie, `GET /v2/memories/search` (and `/v2/memories/*`) answered 500 from Better Auth `getSession` (`APIError`) instead of 401, so the app shows a failure instead of signing the person in again. Steps: reproduce in an e2e test with a stale or foreign session, map Better Auth's session errors to 401 at the auth boundary (logged without secrets), and keep real failures as 500.

Commit: `Answer a stale session with 401`

## Native UI track (C132)

Added by the orchestrator, 2026-10-17, after the owner's answers to the native UI review: the app was built from hand-drawn views that imitate iOS 26 and Material 3, and C132 asks for the platforms' own components. **Read [ui.md](../requirements/ui.md) (rewritten for C132) and C132 before any NU card.** The mock-up screens are a reference for content and flow only.

Rules for every NU card:
- Use the platform's own component wherever the platform or an installed library has one:
  - native-stack header options, `Stack.Toolbar` and `Stack.SearchBar` (expo-router);
  - `presentation: "formSheet"` with `sheetAllowedDetents`;
  - `@expo/ui`: SwiftUI on iOS, Jetpack Compose on Android;
  - React Native core `Alert`, `ActionSheetIOS` and `Share`.

  A hand-drawn stand-in for one of these needs the orchestrator's agreement, cited in the card's ledger lines.
- Colours, type, spacing and radii come only from the NU-01 design-system tokens, and icons only from the NU-02 symbol table.
- No glass on content or inside other glass. No CSS-gradient fades. No overlay placed with `measureInWindow`. No fixed height around text.
- Touch targets are 44pt on iOS and 48dp on Android. Every control has press feedback, and every icon-only control has a label.
- Behaviour comes from the existing feature hooks and APIs. An NU card changes no server behaviour.
- Files: each card owns the files it lists. FT, P3-22 and M14 work is in flight in most feature folders, so a card's deps name the cards whose files it needs, and it waits for them.
  - A shared kit file (`src/ui/components/*`) keeps its props unless the card lists every caller.
  - Cards that change route options in `app/_layout.tsx`, or the mocks in `tests/client/messenger/ui.support.ts`, run one at a time.
- Tests are unit tests through components and hooks in `tests/client/messenger/`, with native modules mocked in `ui.support.ts`. No emulator, simulator or Maestro until NU-16 (C124).
- New dependencies take exact versions and are added by the card that needs them (agents.md §10).
- Paths: `src/` and `app/` are under `packages/client/messenger/`; `CR` is the connector runtime, as elsewhere in this plan.

### NU-01 Design system: tokens, dark mode and text styles

Files: `src/ui/theme/**`, the internals of `src/ui/components/**` except `Icon.tsx` (colour, type, press and hit-area code only, with props unchanged), `app.config.ts` (`userInterfaceStyle` only), and `tests/client/messenger/{ui-theme,ui-transparency,ui-controls,ui-lists,ui-marks}.unit.test.ts` with `ui.support.ts`.

Steps:
1. **Semantic tokens in the shadcn/Tailwind style (ui.md §1.2).** The tokens are background, foreground, card, muted, muted-foreground, primary, primary-foreground, accent, accent-foreground, destructive, border and ring. The app tokens are bubble-in and bubble-out with their foregrounds, failure, offline, the network colours, the avatar tints, the photo placeholder and the media scrim.
   - Each token has a light and a dark value.
   - iOS resolves the tokens to system colours with `PlatformColor`, and the teal and its tint fill with `DynamicColorIOS`.
   - Android resolves them to a Material 3 light and dark scheme seeded from the teal.
2. The theme follows `useColorScheme()`. `@expo/ui` hosts such as `ToggleRow` take the current scheme instead of `"light"`. `app.config.ts` sets `userInterfaceStyle: "automatic"`.
3. Every wash computed today with `withAlpha` (the 12% tint, the scrims) becomes its own token, because `PlatformColor` values can't be mixed in JS. Delete `withAlpha` when nothing uses it.
4. Keep the current role names (`theme.colors.label` and the rest) as the read API during the migration, each one resolving to a token. New code names tokens. NU-15 removes the old names.
5. Text: on iOS each role sets `dynamicTypeRamp` (ui.md §1.3). Android keeps the M3 sp sizes. Keep the existing `maxFontSizeMultiplier` caps from `src/limits.ts`; FT-05 and FT-07 own that file.
6. **Touch and feedback.** The hit area is 44pt on iOS and 48dp on Android, and `hitSlopFor` reads it from the theme.
   - On iOS, a pressed row shows a highlight token behind it instead of dimming to opacity 0.6, and a plain text button dims its label only.
   - Android ripples use the foreground token at the M3 pressed state layer.
   - Add press feedback to `LetterIndex`, `PageDots` and `Sparkle`.
7. Remove the app's own Reduce Transparency store (`transparency.ts` and the theme's glass flag), because native glass adapts itself. Keep only what a test shows a custom view still needs.

Acceptance: unit tests for token resolution in both appearances, 4.5:1 contrast for every Android text/background pair in both appearances, the hit area and the press feedback per platform; the step 7 gate with `typecheck:mobile`.

Commit: `Add the design-system tokens and dark mode`

### NU-02 SF Symbols and Material Symbols

Deps: NU-01.

Files: `src/ui/icons.ts`, `src/ui/networks.ts`, `src/ui/components/Icon.tsx`, `packages/client/messenger/package.json`, `bun.lock`, `docs/requirements/ui.md` (§1.8 table rows only), and `tests/client/messenger/{ui-marks,ui-icons}.unit.test.ts` with `ui.support.ts`.

Steps:
1. Add `expo-symbols` as a direct dependency, at the 57.0.3 already in the lockfile through expo-router. Remove `lucide-react-native`.
2. `ICONS` maps every semantic name to `{ ios, android }`, taken from ui.md §1.8 and typed as expo-symbols' `SFSymbol` and `AndroidSymbol`, so a missing name fails `typecheck`.
   - Names the ui.md table lacks (location, document, people, the Space glyphs and the rest) take the closest symbol, and the card adds them to the table.
   - `Icon` renders `SymbolView` in the token colour, at a size that follows the text size.
3. Export the same table to native components: `icon="sf:…"` for `Stack.Toolbar`, SwiftUI `systemImage`, and the Material name for Compose.
4. The network badge marks and the illustration glyphs use the table too.

Acceptance: a unit test that every semantic name has both platform names and no source file imports `lucide-react-native`; the step 7 gate with `typecheck:mobile` and `knip`.

Commit: `Draw icons as SF Symbols and Material Symbols`

### NU-03 Native controls behind the kit's props

Deps: NU-02.

Files: `src/ui/components/{PrimaryButton,SecondaryButton,PillButton,GlassIconButton,ActionButton,ConfirmDialog,SegmentedControl,SelectMark,ToggleRow,ProgressBar,ProgressRing,StepProgress,GoogleSignInButton,GlassSurface}.tsx`, `tests/client/messenger/{ui-controls,ui-action-button,ui-settings-primitives,ui-flow-primitives,ui-first-run}.unit.test.ts` and `ui.support.ts`.

Steps:
1. **Buttons** become `@expo/ui` buttons, each keeping its props so no screen changes:

   | Kit button | iOS (SwiftUI) | Android (Compose) |
   | --- | --- | --- |
   | `PrimaryButton` | `Button` with `buttonStyle('glassProminent')` in the tint | filled `Button` |
   | `SecondaryButton`, glass | `buttonStyle('glass')` | filled tonal button |
   | `SecondaryButton`, text | borderless button | text button |
   | `GlassIconButton` | glass button showing a symbol | standard `IconButton` |
   | `PillButton` | small bordered prominent button | tonal button |

   The glass then reacts to touch, which the hand-built layer could not do.
2. **`ConfirmDialog`** becomes the native alert, keeping its props. iOS uses `@expo/ui` `ConfirmationDialog` for destructive choices and `Alert` for the rest. Android uses Compose `AlertDialog`. The field variant is a native alert with a text field: `Alert.prompt` on iOS, `AlertDialog` with a `TextField` on Android. The provider action is an alert button that starts the provider's own re-authentication.
3. **Other controls:**
   - `SegmentedControl`: a segmented SwiftUI `Picker`, or `SingleChoiceSegmentedButtonRow`.
   - `SelectMark`: the system checkmark on iOS, Compose `Checkbox` on Android.
   - `ProgressBar`, `ProgressRing` and `StepProgress`: `ProgressView` or `Gauge`, and Compose progress indicators.
4. `GoogleSignInButton` keeps Google's artwork, adds its dark variant, and moves onto the tokens.
5. `GlassSurface` keeps only what custom floating controls need, and draws its content inside the `GlassView`. It drops the `backdrop` and `softTint` tones once nothing uses them.

Acceptance: unit tests per component through the `@expo/ui` mocks (props mapped to native props, labels, disabled and destructive states); the step 7 gate with `typecheck:mobile`.

Commit: `Use native buttons, dialogs and controls in the kit`

### NU-04 Native navigation bar on chats and conversation

Deps: NU-03, FT-04 (owns `app/_layout.tsx`), FT-07 (owns `ChatsView.tsx` and `ChatList.tsx`).

Files: `app/_layout.tsx`, `src/ui/shell/**` except `FirstRunPage.tsx`, `src/ui/components/{ScrollEdge,TabCarousel}.tsx`, `src/features/chats/{screens/ChatsScreen.tsx,components/ChatsLayout.tsx,components/ChatRow.tsx,components/ChatsView.tsx,components/ChatList.tsx}`, `src/features/conversation/{screens/ConversationScreen.tsx,components/ConversationHeader.tsx,floating.ts}`, `src/features/account/{screens/UpdateScreen.tsx,components/Form.tsx}`, and `tests/client/messenger/{chats-layout,chat-rows,conversation-screen,ui-shell}.unit.test.ts`.

Steps:
1. **Native header.** Turn the native header back on through `ShellStack` and the route options.
   - iOS 26 uses `headerTransparent` with `scrollEdgeEffects`.
   - Use `headerLargeTitle` where ui.md has a large title, `headerBackButtonMenuEnabled`, and ui.md's titles. Android gets the native top app bar.
   - Routes this card doesn't convert keep `ScreenHeader` until their own card: chat settings, settings, the new-Space flow, the first run and search.
2. Bar items go through `Stack.Toolbar` (`Button`, `Menu`, `View`, `Badge`) with NU-02 symbols.
3. **Chats (ui.md §3.1):**
   - the large title "Chats", the avatar as a leading `Stack.Toolbar.View`, and Compose trailing;
   - the Space tabs under the title: capsule tabs on iOS, M3 scrollable tabs drawn from the tokens on Android, since `@expo/ui` has no tab row;
   - swiping the list switches Space. Use a paging list of tab pages, or `@expo/ui` `HorizontalPager` if it can host the RN list. Pick after measuring with 5,000 chats, and record why.

   The search capsule stays in the list header until NU-05. Add swipe actions (mute, read or unread, where the hooks have them) and press highlights to chat rows.
4. **Conversation (ui.md §3.2):**
   - the system back button;
   - a custom title view (`headerTitle`) with the avatar, name, member count and badge, which opens chat settings;
   - Search as a toolbar button.

   Content insets come from the native header (`contentInsetAdjustmentBehavior`), so `useHeaderInset` and `TITLE_EXTRA` go. The keyboard and composer stay as they are until NU-07.
5. **Update screen:** one title, and an Update button that opens the store listing. The button is hidden, and says why, until the app has store URLs (owner input at publication).
6. The status bar follows the appearance instead of `barStyle="dark-content"`.
7. **Waits on Chats (C131).** `useChatList` (FT-07) returns `reading: "reading" | "overdue" | null`, with a 15-second budget.
   - `ChatsView` and `ChatList` render `"overdue"` as the reason with a native Try again button that calls `chats.retry`, which also re-asks a first read that never answered.
   - Fix on the way: "Reading chats…" is hidden today while `hasMore` is true, because the empty block is suppressed, so "More chats" shows over a blank list. The reading state shows whenever there are no rows.

   FT-07 lands the state only; this card draws it.

Acceptance: unit tests that converted routes declare native header options (title, large title, toolbar items with labels and symbols), that Chats switches Space by tap and by swipe, that the conversation title opens chat settings, and that the chats wait shows its reason and retry past the budget; the step 7 gate with `typecheck:mobile`.

Commit: `Use the native navigation bar on chats and conversation`

### NU-05 Native search and the Sources sheet

Deps: NU-04.

Files: `app/_layout.tsx` (search and sources routes), `app/search/**`, `app/memories/**`, `src/features/search/**`, `src/features/memories/{screens,components}/**`, `src/features/memories/{queries,results}.ts`, `src/features/chats/components/ChatsLayout.tsx`, `src/features/conversation/routes.ts`, `src/ui/components/{SearchField,SearchCapsule,TabRow,Menu}.tsx`, and `tests/client/messenger/{search,search-navigation,search-sheet,search-views,ui-search,memories,memory-results,memory-search}.unit.test.ts`.

Steps:
1. **Search on Chats** is the native search bar (`Stack.SearchBar` or `headerSearchBarOptions`, placeholder "Search messages and memories").
   - On iOS it activates in place, and the screen shows results while it is active.
   - On Android the `@expo/ui` `SearchBar` expands into a full-screen search view.
   - The `/search` transparent route and its `BottomSheet` go. A link to `/search` opens Chats with search active.
2. **Search in one chat** is a pushed screen with its own focused native search bar, scoped to the chat. The placeholder names the chat, or a search token does where the bar supports one.
3. **Scope and sort.** The scopes are native controls: a segmented `Picker` under the bar on iOS, `SingleChoiceSegmentedButtonRow` on Android. Sort is a native menu (`Stack.Toolbar.Menu` with checked actions, or `DropdownMenu`). Remove `MENU_ANCHOR`, and remove the `Keyboard.dismiss()` workaround in `navigation.ts` if the native bar makes it unnecessary.
4. **Sources** is `presentation: "formSheet"` with `sheetAllowedDetents` [0.5, 1], `sheetGrabberVisible` and the system close button. Its rows sit in a grouped list with no glass. "Delete this memory" is a destructive button confirmed natively (NU-03).
5. **Shared memories** (`GroupMemoriesScreen`, `MemoryList`, `MemoryRowView`, `AssignmentList`):
   - tokens and kit only, no hex colours or raw font sizes;
   - full touch targets and press feedback, including "Replaced by";
   - dates in the phone's local day with `Intl.DateTimeFormat` (also in `results.ts`);
   - native loading and empty states.
6. **Clear progress:** replace the 2-second `refetchInterval` poll in `memories/queries.ts` with invalidation from the change feed or a sync hint, as `remember.ts` does (agents.md §4.11).

Acceptance: unit tests for search activation, scope and sort, chat-scoped search, the Sources sheet options, dates in two time zones, and the clear-progress invalidation; the step 7 gate with `typecheck:mobile`.

Commit: `Use the native search bar and a native Sources sheet`

### NU-06 Message context menu and popovers

Deps: NU-04.

Files: `src/features/conversation/components/{MessageMenu,MessageMenuView,MessageItem,MemorySparkle,MemoryPopoverView,MemoriesGroup,RememberRowView,ReactionsRow,Bubble}.tsx`, `src/features/conversation/{message-menu,message-menu-actions,remember-row}.ts`, `src/features/conversation/screens/{ForwardScreen,MessageInfoScreen}.tsx`, `src/features/composer/{components/Composer.tsx,components/AttachMenu.tsx,attach-anchor.ts}`, `src/ui/components/{ActionMenu,ActionRow,Popover,PopoverFrame,popoverPlacement,useAnchor,Sparkle}.ts(x)`, `src/ui/catalogue/**`, and `tests/client/messenger/{message-menu,conversation-bubbles,ui-action-menu,ui-popover}.unit.test.ts`.

Steps:
1. **iOS context menu** (ui.md §3.3): the bubble triggers an `@expo/ui` `ContextMenu`, with `ContextMenu.Preview` showing the bubble.
   - The items are those `menuActions` allows: Reply, Forward, Copy, Message info, Remember this, and Star or Unstar (M14). A "Memories" section lists the message's memories and "View all message memories…".
   - Reactions (M14) sit at the top of the menu as a native palette: an `@expo/ui` `Picker` with `pickerStyle('palette')` holding the six reaction symbols. M14's `ReactionsRow` (a glass row above the bubble) goes on iOS.
   - The system draws the lift, blur and haptic.
   - Remember this confirms with Undo after the menu closes.
2. **Android selection mode:** a long-press highlights the message.
   - The top app bar shows the count and the `menuActions` items: the most used as actions (Reply, Copy, Forward) and the rest in the overflow menu (Message info, Remember this, Star or Unstar). A Memories action opens a `DropdownMenu` of the memories.
   - Reactions show above the selected bubble as an M3 surface (`ReactionsRow` restyled, not glass), as Android messaging apps do.
   - Back ends selection.
3. **Memory sparkle:** it opens the SwiftUI `Popover` (attached to the sparkle, with an arrow) on iOS and a Compose `DropdownMenu` on it on Android.
4. **Attach button:** it opens a native menu (Photo, File, Location) through `@expo/ui` `Menu` or `DropdownMenu`. `attach-anchor.ts` goes.
5. **Cleanup:** delete `Popover`, `PopoverFrame`, `popoverPlacement`, `useAnchor`, `ActionMenu`, `ActionRow` and the lifted-bubble copy, and update the catalogue demos.
6. **Forward To and Message Info (M14):** both already have native headers.
   - Forward To's chat list gets the native search bar, and platform multi-select if it allows more than one chat.
   - Message Info becomes a native form (`Form` on iOS, list items on Android).

Acceptance: unit tests for the items per capability, the reaction palette, the Memories section, Android selection mode with its overflow, the popover content, the attach menu, and the Forward To search; the step 7 gate with `typecheck:mobile` and `knip`.

Commit: `Use the native context menu and popovers in conversations`

### NU-07 Keyboard, composer and the reply sheet

Deps: NU-06, FT-07 (owns `src/features/suggestions/{slot,api}.ts`, whose wait states this card draws).

Files: `src/features/conversation/{anchor,floating,reply-sheet,reply-start,model}.ts(x)`, `src/features/conversation/screens/ConversationScreen.tsx`, `src/features/conversation/components/{Conversation,Timeline,ComposerDock,ReplyTray,ReplySheetContent,CollapsedStrip,SuggestionCard,InlineSuggestions,SendRows,SendFooter,RepliedQuote,BubbleParts}.tsx`, `src/features/composer/{components/ComposerView.tsx,hooks/useKeyboardOpen.ts}`, `src/features/suggestions/components/**`, `packages/client/messenger/package.json`, `bun.lock`, and `tests/client/messenger/{timeline-anchor,timeline-anchor-events,conversation-composer,conversation-cards,reply-sheet,reply-sheet-views,refine}.unit.test.ts`.

Steps:
1. **Keyboard.** Add `react-native-keyboard-controller` at an exact version for RN 0.86 and Expo 57. Move the timeline and composer onto it (`KeyboardChatScrollView`, or `KeyboardStickyView` with the list's own insets), so both follow the keyboard frame by frame, with interactive dismissal.
   - Remove `KeyboardAvoidingView`, `useKeyboardOpen`, the dock offsets in `floating.ts` and the scroll anchor in `anchor.ts` where the library makes them unnecessary.
   - If a spike shows it can't drive FlashList 2's bottom start, ask the orchestrator. The fallback is `automaticallyAdjustKeyboardInsets` on the list.
2. **Reply sheet (ui.md §3.4):** a native sheet with a strip height and a half-screen height, with the timeline usable behind it at both.
   - On iOS, `@expo/ui` `BottomSheet` with `presentationDetents` and `presentationBackgroundInteraction`.
   - On Android, a formSheet route with `sheetLargestUndimmedDetentIndex`, or a Compose sheet. Measure both and record the choice.
   - Dragging the timeline moves the sheet to its strip, and dragging the sheet down from the strip closes it. `CollapsedStrip` becomes the strip-height content.
   - Option rows, status and the real-reply quote are filled rows, not glass.
   - The "From N memories" sources chip (M14) on each option gets the Memory symbol and the token chip style. Tapping it opens Sources (NU-05), with press feedback and a 44pt or 48dp target.
3. **Inline suggestion card:** opaque, with no glass and no fade band, and press feedback on its rows.
4. **Composer.**
   - On iOS it is one glass group (`GlassContainer`): attach, the field with the wand, and send as the prominent glass button. On Android it is an M3 surface.
   - Add press feedback to the wand, close, send, Retry and "Older sent messages".
5. **Suggestion waits (C131):** the suggestion slots already render FT-07's states (`unavailable` with `retry: true`, `errorText`) through the existing status rows. This card restyles those rows only: native text, a native retry button and press feedback.

Acceptance: unit tests for the sheet heights and transitions, the keyboard insets with mocked keyboard frames, the composer controls with their feedback, and the suggestion waits' reason and retry; the step 7 gate with `typecheck:mobile` and `knip`.

Commit: `Move the composer and reply sheet onto native keyboard handling and sheets`

### NU-08 Message links, selection and a media viewer

Deps: NU-07.

Files: `src/features/conversation/{components/Bubble.tsx,bubble-view.ts}`, `src/features/media/**`, `app/media/**` (new), `app/_layout.tsx` (one route), `packages/client/messenger/package.json`, `bun.lock`, and `tests/client/messenger/{conversation-bubbles,media}.unit.test.ts`.

Steps:
1. **Links:** links, phone numbers and dates in message text are tappable and open the system handler. Use the platform's data detectors, or a tested parser on both platforms.
2. **Selection:** the context menu adds Select, which opens the message as selectable text.
3. **Media:**
   - Tapping a photo opens a full-screen viewer: pinch to zoom, swipe down to close, and the system share sheet.
   - A file opens in Quick Look on iOS, or the system chooser on Android.
   - Use `expo-image` (exact version), which replaces the `key={attempt}` remount retry.
4. Android gets a haptic on long-press; iOS has the system's.

Acceptance: unit tests for detection (URLs and phone numbers in English, Chinese and Malay text), the viewer route and the file-open call; the step 7 gate with `typecheck:mobile`.

Commit: `Add links, selection and a media viewer to messages`

### NU-09 Settings as a native list

Deps: NU-04, P3-22 (owns `AccountSections.tsx`, `PrivacyGroup.tsx` and their tests).

Files: `app/_layout.tsx` (settings route), `src/features/account/components/settings/**`, `src/features/account/screens/SettingsScreen.tsx`, and `tests/client/messenger/{settings-screen,settings-data,ui-settings-primitives}.unit.test.ts`.

Steps:
1. Settings uses the native header with the large title "Settings". `SettingsFrame`'s drawn title goes.
2. **iOS:** the body is a SwiftUI `Form` (`@expo/ui` `Form`, `Section`, `LabeledContent`, `Toggle`, `Button`) in ui.md §3.10 order.
   - Destructive actions are destructive buttons, and Sign out is one of them.
   - Revoke is a swipe action as well as a button.
3. **Android:** Compose list items in a `LazyColumn`, with trailing icon buttons or an overflow menu and no chevrons.
4. **Rows:**
   - The preview toggle shows no value until the setting is read.
   - Join a Space is a native alert with a field (NU-03).
   - Sign in from Settings opens a sign-in sheet with the provider buttons, not the whole first run.
5. **iOS notifications row:** shows the current permission and opens the system settings (`Linking.openSettings()`), since iOS notifications must work at release (C132).
6. **Delete account:** the native confirmation shows the message from `useDeleteAccount`'s `loadConfirmationMessage()` (P3-22) instead of the constant `DELETION_MESSAGE`.

Acceptance: unit tests for each row's action and confirmation (including the loaded deletion message), the unread toggle state and the list structure per platform; the step 7 gate with `typecheck:mobile`.

Commit: `Rebuild settings as a native list`

### NU-10 Chat settings as a native list

Deps: NU-04, M14 (done: it added group options, members, starred messages and the media gallery).

Files: `app/_layout.tsx` (the chat settings route), `src/features/chat-settings/**`, and `tests/client/messenger/{chat-settings-logic,chat-settings-views}.unit.test.ts`.

Steps:
1. **Header:** the native header with the system back button, and the avatar block under it (ui.md §3.5). The action row uses native round buttons (NU-03).
2. **Lists:** a SwiftUI `Form` on iOS and Compose list items on Android, with native confirmations (NU-03). Clearing memories shows a native progress view.
3. **Open in app:** `Linking.canOpenURL`, with the schemes declared, replaces matching React Native's error text in `open-app.ts`.
4. **Announcements:** failures are announced with `AccessibilityInfo.announceForAccessibility`, because `accessibilityLiveRegion` is Android-only.
5. **M14's sections and screens** (members, starred messages, group options, the gallery strip and `Thumbnail`) move into the native form with the rest.
   - The Media, Links and Docs screen picks its scope with the native segmented control (NU-03). Its grid tiles get press feedback, and a photo opens in NU-08's viewer once that lands.
   - The Starred Messages and members screens use native list rows.

Acceptance: unit tests for each row, its confirmation, the open-in-app check, the gallery scopes and the starred and members rows; the step 7 gate with `typecheck:mobile`.

Commit: `Rebuild chat settings as a native list`

### NU-11 The new-Space flow and the Space screen

Deps: NU-04, FT-05 (owns `draft.ts`, `requests.ts`, `creation.ts`, `space-creation.ts`, `useSubscribe.ts`), FT-06 (the memory-progress model), P3-22 (owns `SpaceScreen.tsx` and the billing API for Resubscribe).

Files: `app/_layout.tsx` (group routes), `app/groups/**`, `app/join/**`, `src/features/groups/{components,screens}/**`, `src/features/groups/hooks/useFlowNavigation.ts`, `src/features/groups/{steps,routes,chooser,invite-link}.ts`, `src/ui/components/{LetterIndex,RemovableAvatar,IconPicker,PlanCard,GlassCard}.tsx`, `src/features/sync/api.ts` (knip tags only), the path alias in `tsconfig.json`, `metro.config.js` and the import-ban rule (this card authorizes that lint change), and `tests/client/messenger/{space-flow,space-flow-views,space-screen,space-links,join-link,group-members,group-views}.unit.test.ts`.

Steps:
1. **Flow presentation.** The flow becomes a nested stack (`app/groups/new/_layout.tsx`), presented as a sheet on iOS and a full-screen modal on Android.
   - It has native back, the system close button and native large titles, with "Step n of 4" under the title. Skip and Not now are bar buttons.
   - Route files import screens through a path alias instead of `../../../src`, which is why `steps.ts` kept the routes flat.
2. **Choose Chats:**
   - the native search bar for the list;
   - the platform's multi-select: checkmarks on iOS, Compose `Checkbox` on Android;
   - Select all as a toggle;
   - the draggable iOS section index, or sticky letter headers on Android.
3. **Space screen:** a native form (`Form` on iOS, list items on Android) with the chats in their own section. Members are virtualised and page as you scroll.
4. **Confirmations:** confirm every destructive or privileged change: removing a member, revoking the invite link or an invitation, and making someone an admin. Remove is also an iOS swipe action.
5. **Bugs on the way:**
   - the plan header shows the chosen Space icon (`SubscriptionView.tsx:49`);
   - "Not now" dismisses instead of pushing All Plans;
   - Leave and Delete fall back to Chats when there is no history;
   - the join screen gets a close button and a progress indicator;
   - one invite message builder for all three share paths.
6. **Invite links:** keep `telephone-computer://` until the owner provides a domain for https Universal Links and App Links. Record that as an owner step under Blockers when the card starts.
7. **First-run states on the Space (C131).** FT-05, FT-06 and P3-22 land the logic only; this card draws it.
   - Memory reading progress under the Space's status line, from FT-06's `useSpaceMemoryProgress(status)` in `src/features/sync/api.ts`, in a native progress view.
     - It returns `MemoryProgress | null`: `{ state: waiting | reading | done, read, found, unread, fraction, text, note | null }`, where `text` reads "1,240 of 18,000 messages read".
     - Null means no Space applies, and nothing is drawn.
     - Until FT-10 lands, the figure is the phone's total over every active Space. After FT-10 the hook takes the Space id.
     - Remove the hook's `@public` knip tag when this card imports it.
   - The Subscribing wait from `useSubscribe` (FT-05, `stuck: "creation_timeout" | null`, with its copy in `groups/text.ts`): past its budget, the reason and the fix replace the spinner.
   - Resubscribe on a paused Space, for the owner only: shown when `billing.canResubscribe(group)` is true, calling `billing.resubscribe(group.groupId)`, with the outcome from `billing.resubscribeWords(outcome)`, and disabled while `billing.busy` (P3-22). It is a native button, with the result in a native alert.

Acceptance: unit tests for the flow's presentation and back, selection, the confirmations, the icon fix, the share message, the memory progress, the Subscribing exit and Resubscribe (owner only, busy, each outcome); the step 7 gate with `typecheck:mobile` and `lint`.

Commit: `Rebuild the Space flow and screen with native components`

### NU-12 First run and linking screens

Deps: NU-04, FT-04 (owns `src/features/auth/**` and `app/onboarding/**`, and gives `useSetupStatus` and the persisted first-run step), FT-06 (the phone-import and memory-progress models), FT-07 (owns `WelcomeScreen.tsx`, `src/features/connections/components/**` and the wait states).

Files: `src/ui/shell/FirstRunPage.tsx`, `src/ui/components/{BottomAction,BottomDock,PageDots,BottomSheet}.tsx`, `src/features/auth/{screens,components}/**`, `src/features/auth/notification-permission.ts`, `src/features/connections/{screens,components}/**` except the Meta login internals (NU-13), `src/features/sync/{screens,components}/**`, `src/features/sync/import-progress.ts`, `src/features/sync/api.ts` (knip tags only), `app/onboarding/**`, `packages/client/messenger/package.json`, `bun.lock`, and `tests/client/messenger/{first-run-screens,ui-first-run,link-apps,pairing-code,whatsapp-stages,whatsapp-pairing-display,import-progress}.unit.test.ts`.

Steps:
1. **Native header.** The onboarding stack shows the native header: back, Skip as a bar button, and native large titles.
   - `FirstRunPage` drops its grid offsets and fixed boxes.
   - Illustrations scale with the width and keep text outside the art, or become image assets.
2. **How It Works:** a real pager with the platform page indicator: a paging `ScrollView`, SwiftUI `TabView` in page style, or Compose `HorizontalPager`.
3. **Notifications:** "Turn on notifications" shows the real system prompt on both platforms (C132). On iOS that's `UNUserNotificationCenter` authorization, through `expo-notifications` (exact version) or a platform call. On Android, "never ask again" leads to the system settings. The art that imitates system notification banners goes.
4. **Country:** a native picker (`Picker` on iOS, `ExposedDropdownMenuBox` on Android) replaces `CountrySheet`. Delete `BottomSheet` if this was its last caller.
5. **Pairing code:**
   - selectable text with a text accessibility role, sized by text style rather than fixed tiles;
   - the countdown follows the pairing deadline FT-07 settles;
   - waiting shows a native progress indicator.
6. **Importing Chats (FTUE08, C131):** the import onto the phone, from FT-06's `usePhoneImports()` in `src/features/sync/api.ts`, which reads FT-04's `history_received` fact.
   - The hook returns `{ ready, apps[], done, stuck, title, subtitle, primaryLabel, footnote }`. It lists only linked apps.
   - Each app is `{ network, name, phase: waiting_for_phone | receiving | creating_chats | done, done, conversations, chats, messages, fraction | null, phaseLabel, counts[], label, stuck: { code, reason, fix } | null }`.
   - Draw one native progress view per app (NU-03), indeterminate while `fraction` is null, with its counts and phase label. An app with `stuck` shows the reason and the fix.
   - It never waits on a Space or the server.
   - Delete what the old screen used: `useImportProgress`; `importRow`, `importOverall`, `importedText`, `ImportRow` and `ImportOverall` in `sync/import-progress.ts`; and `ImportRowView`. Remove the `@public` knip tag on each hook this card imports.
7. **Every first-run wait has an exit (C131).** Past its budget, each wait replaces its spinner with the reason and the fix. That covers the WhatsApp pairing stages and the relinking refusal ("Unlink WhatsApp first"), with the states from FT-07's `whatsapp-login.ts`, `whatsapp-stages.ts` and the API client. The FT cards land the states only; this card draws them. `WelcomeScreen` already renders FT-07's sign-in states, so for sign-in this card restyles them only, and shows a failure in a native alert.
8. **FTUE11** shows memory reading progress from FT-06's `useAllSetMemoryProgress()` (the same `MemoryProgress | null`) when a Space was created. A null result draws nothing.
9. **Resume:** the first run opens on the persisted step from FT-04 after a kill; the screens only render it.

Acceptance: unit tests for each page's header options, the pager, the permission flow on both platforms, the picker, the pairing code, each import phase, each wait's reason and fix past its budget, the FTUE11 progress and the resumed step; the step 7 gate with `typecheck:mobile`.

Commit: `Rebuild the first run and linking on native components`

### NU-13 Instagram and Messenger on the provider's login page

Deps: NU-12, FT-01 and FT-03 (own `CR/go/mobile` runtime files), FT-07 (owns `src/features/connections/components/**`).

Files: `CR/go/mobile/meta*.go`, `packages/common/contracts/native/meta-login.ts`, `src/features/connections/{meta*.ts,components/MetaPages.tsx,components/MetaStepForm.tsx,screens/MetaLinkScreen.tsx}`, a research note under `docs/research/`, `packages/client/messenger/package.json` and `bun.lock`.

Steps:
1. **Research first:** a note under `docs/research/`, from primary sources. It covers:
   - how Beeper links Instagram and Messenger today;
   - which login flows the pinned mautrix-meta offers;
   - what a login window must capture.

   If the pinned connector has no flow that works from the provider's page, ask the orchestrator before going further.
2. **Login window:** the provider's own login page opens in a window inside the app (`react-native-webview`, exact version). The session goes to the connector on the device only (C21, C130), and nothing is logged or sent to the server.
3. **Cleanup:** remove the app's own username and password form. Keep the consent copy from ui.md §3.11.

Acceptance: Go tests for the session login through a fake; TS tests for the window flow and its failure exits; the step 7 gate.

Commit: `Link Instagram and Messenger on the provider's login page`

### NU-14 Native pairing surfaces

Files: `plugins/pairing-widget/**`, `modules/connector-runtime/android/src/main/java/computer/telephone/connectors/pairing/**`, `modules/connector-runtime/android/src/main/res/**` (the status icon), and `tests/client/messenger/{pairing-android,pairing-live-activity-plugin}.unit.test.ts`.

Steps:
1. **iOS Live Activity:**
   - text styles or `@ScaledMetric` instead of fixed sizes;
   - the tint as an asset-catalogue colour with a dark variant;
   - the app's icon instead of an iPhone symbol;
   - a tap opens the app where it was. Use no `widgetURL` unless a test shows the link lands on the existing screen without pushing a second one.
2. **Android:** a monochrome `ic_stat_*` small icon, and light and dark theme colours from the app's teal scheme in the picture-in-picture activity (no wallpaper-based dynamic colour, matching NU-01 and ui.md §1.2).
3. **Fallback:** when picture-in-picture is unavailable and notifications are refused, the screen says so instead of promising a window, using what the existing platform call returns. Any contract change waits for FT-03, which owns `packages/common/contracts/native/**`.

Acceptance: the plugin output test; unit tests for the fallback result; the step 7 gate.

Commit: `Follow platform conventions on the pairing surfaces`

### NU-15 Glass cleanup; remove the hand-built kit

Deps: NU-05, NU-07…NU-13.

Files: `src/ui/**`, `app/ui-catalogue.tsx`, and the `tests/client/messenger/ui-*.unit.test.ts` files with `ui.support.ts`.

Steps:
1. **Delete the hand-built primitives:** `ScreenHeader`, `ScrollEdge`, `BottomSheet`, `Menu`, `TabRow`, `SearchField`, `SearchCapsule`, `CardRow`, `FieldRow`, `GlassCard`, `SelectableCard`, and every other primitive left with no consumer, until `knip` is clean.
2. **Remove the old colour role names** (NU-01 step 4), so every file names tokens.
3. **Glass audit:**
   - no glass on content;
   - no glass inside glass;
   - neighbouring glass shares one `GlassContainer`;
   - no backdrop tone.
4. **Catalogue:** update or delete it (UI-10 step 4).

Acceptance: tests that find no `lucide-react-native`, `experimental_backgroundImage`, overlay `measureInWindow` or hex colour outside the token files; the step 7 gate with `typecheck:mobile` and `knip`.

Commit: `Remove the hand-built UI kit`

### NU-19 Native forms and fields for the remaining lists

Added by the orchestrator, 2026-10-17, from the NU-15 review: three hand-built primitives still have consumers.

Deps: NU-15. Runs before NU-16, so the device run covers the final forms.

Files: `src/ui/components/{ListGroup,ListRow,CardRow,FieldRow}.tsx` and `cardRowPosition`, their consumers (AllSetPage, NotificationsPage, AboutYouScreen, LinkAppsScreen, MetaPages, WhatsAppBeforeStage, WhatsAppNumberStage, MetaSignInWindow, PasscodeNotice, SearchList, MemoryRowView, AssignmentList), and their tests.

Steps:
1. Move the short static lists (first run, linking, the passcode notice) onto NU-11's FormScreen (SwiftUI `Form` on iOS, `ListItem`s on Android).
2. Replace FieldRow with native text fields: an `@expo/ui` SwiftUI `TextField` in a Form row on iOS, a Compose `TextField` with label, supporting text and isError on Android, for the name and the phone number, keeping their content types for autofill.
3. Keep the virtualized result lists (search, memories, assignments) as RN rows in FlashList, but drop CardRow's hand-drawn group corners: a plain list with platform highlights and dividers on iOS, spacing only on Android, like the chat list.
4. Delete ListGroup, ListRow, CardRow, cardRowPosition and FieldRow, with a source-scan test that they stay gone.

Acceptance: unit tests through the converted screens and fields; the source-scan test; the step 7 gate with `typecheck:mobile` and `knip`.

Commit: `Use native forms and fields for the remaining lists`

### NU-18 Screen snapshots and a design review page

Added by the orchestrator, 2026-10-17, from the owner: "at the end of the design refactor & all, can you add snapshot tests to each screen, then compile them into an artifact so i can give comments on the implemented app design".

Deps: NU-15 and NU-17 (the refactor finished), and the e2e stack and fake-source build used by NU-16.

Steps:
1. A snapshot run that opens every screen and state in ui.md §3 (each first-run page, chats with Spaces, a conversation with replies, suggestions and the context menu or selection mode, search and Sources, chat settings, settings, the new-Space flow and plans, the Space screen, the C131 waits and stuck states, the C134 sync status, gift and over-seat states) on the Android emulator (and the iOS Simulator once installed), in light and dark, at default and largest text. Data comes only from the fake source and the e2e stack, never a real account, so no private chat appears.
2. Each capture is stored by screen, state, platform, appearance and text size, with the commit. A later run compares against the stored set and reports changed screens (a pixel diff with a threshold), so it doubles as a visual regression check at milestones (C124: device runs stay at milestones).
3. A design review page published as an Artifact: the captures grouped by screen, light and dark side by side, each with its name and state, so the owner can comment on each screen; the orchestrator reads the comments back into cards.

Acceptance: every listed screen and state captured on Android in both appearances; the review page published and shared with the owner; the comparison reports no change on an immediate rerun.

Commit: `Capture every screen for design review`

### NU-16 Mobile flows for the native UI and the milestone run

Deps: NU-14, NU-15, NU-17, UI-10.

Steps:
1. Update the Maestro flows (`.maestro/**`) once for the native components (bar buttons, native menus, sheets, the search bar), using stable accessibility ids.
2. **The milestone run (C124):** on the Android emulator and the iOS Simulator, in light and dark, at the default and the largest text size. Run the flows, plus the review's device checks:
   - glass buttons react to touch;
   - no header flashes on push;
   - the keyboard and composer move together;
   - the reply sheet's two heights;
   - VoiceOver and TalkBack reach the bar first on every converted screen.

Acceptance: the flows pass on both platforms three times in a row; the device checks recorded in the ledger by evidence type.

Commit: `Rewrite the mobile flows for the native UI`

### NU-17 Neutral colours, no brand tint (C135)

Deps: NU-06 (owns the reaction set and the conversation files), NU-11 (owns `IconPicker`, `SpaceIcon` and `groups/icon.ts`), NU-12 (owns the first-run art). All three are in flight; this card follows them.

Files: `src/ui/theme/**`, `src/ui/shell/ShellStack.tsx`, `src/ui/components/{NativeHost,ToggleRow,Avatar,IconTile,IconPicker,SpaceIcon}.tsx`, `src/features/groups/icon.ts`, `src/features/conversation/reactions.ts`, `app.config.ts` (splash and adaptive-icon backgrounds), `plugins/ios-pairing-live-activity.cjs` (the Live Activity colours), `modules/connector-runtime/android/src/main/res/values*/pairing_colors.xml`, and the `tests/client/messenger/ui-*.unit.test.ts` files with their support files.

Steps:
1. **Tokens (ui.md §1.2):** the teal goes everywhere.
   - `primary` and `ring` become the neutral accent: #171717 with white on it in light mode, #EDEDED with #0A0A0A on it in dark mode.
   - `accent` and `secondary` become neutral fills (iOS `tertiarySystemFill`, Android neutral containers). `bubbleOut` is the accent with the opposite neutral for its text.
   - Android's scheme becomes monochrome Material 3 greys with no hue, and no wallpaper colour.
   - Destructive, failure, offline and the network badge colours stay.
   - Glass washes (`primaryGlass`, `primaryGlassSoft`) follow the accent.
   - The contrast tests are updated and still require 4.5:1 for every text pair in both appearances.
2. **System colours stay system** (C135):
   - On iOS, `ShellStack` sets no `headerTintColor`, so bar items and the back chevron are the system's monochrome.
   - `ToggleRow` passes no tint, so the iOS switch keeps the system's colour.
   - `NativeHost`'s `seedColor` is the neutral accent, or none where `@expo/ui` then uses the system's own.
3. **Avatars:** a neutral monogram (ui.md §1.2): one grey fill and initials pair per appearance, with no per-person colour. Sender names in a group then read in the secondary label (NU-07 owns `BubbleParts`, so this card changes only the colour source).
4. **Space icons:** the colour a person picks for a Space icon is their content, not the app's brand. Keep those choices, but on a palette of their own (`spaceIconTints` in the theme), no longer the avatar tints.
5. **Reactions:** WhatsApp's six emoji, 👍 ❤️ 😂 😮 😢 🙏, on every network, so 🙏 replaces ‼️ in `reactions.ts`. The picker shows the emoji, and a reaction someone sends shows the emoji they used.
6. **Outside the app's views:**
   - The splash and adaptive-icon backgrounds (#F5FAFB on Android) become the neutral page colours.
   - The Live Activity's `AppTint` and `AppOnTint` become the accent pair.
   - The Android pairing window's colours become the neutral scheme.
   - A test asserts that each of these equals its token in `tokens.ts`, so they can't drift.

Acceptance: unit tests that no token, asset colour or pairing colour carries the old teal (#0B6F78, #006971, #4FD1DC, #4FD8E3 and their washes), contrast in both appearances on both platforms, iOS bar and switch tints left to the system, neutral avatars, the Space icon palette and the reaction set; the step 7 gate with `typecheck:mobile`.

Commit: `Use neutral colours with no brand tint`

### P3-23 Tell devices when a chat's memories finish clearing

Added by the orchestrator, 2026-10-17, from the NU-05 review: nothing tells a phone that a server-side clear (P3-17's control job) has finished, so the app re-reads only on focus and foreground.

Files: `packages/common/contracts/http/changes.ts`, `packages/server/api/src/jobs/**` (the clear job's completion), `packages/server/common/control-db/queries/{changes,…}.ts`, `src/features/change-feed/apply.ts`, `src/features/memories/**` (invalidation only).

Steps:
1. A change-feed kind `chat_memories` with the chat as its subject, written in the clear job's completing batch for the chat's owner (and members who read its memories through a Space), so the feed's push doorbell invalidates pending clears on their phones.
2. The app's change-feed apply invalidates the chat's memory queries and pending clears on it.

Acceptance: db and e2e tests that a finished clear writes one entry per affected account and that the app invalidates on it; the step 7 gate.

Commit: `Tell devices when a chat's memories finish clearing`

## Design review track (C137)

Added by the orchestrator, 2026-10-19, from the owner's 99 comments on the NU-18 review page and their message: "we need to spend more time on properly doing the material 3 expressive implementation for android. so far the ui reviewed is far from complete & very shoddy"; "next review/feedback cycle i want to see both m3 android & liquid glass ios 27". **Read C137, ui.md and the comment list (`docs/scratch/design-review/2026-10-19-comments.md`, with the screenshots it points to) before any DR card.** Each comment is owned by exactly one card, named in that list.

Rules for every DR card (the NU rules apply, with these changes):
- Android is Material 3 Expressive and iOS is the iOS 27 design language with Liquid Glass (C137). Where `@expo/ui` lacks an M3 Expressive or SwiftUI component, a local Expo module under `modules/` may host it; a hand-drawn stand-in still needs the orchestrator's agreement.
- The owner asked for the second suggestion to fade under a gradient (C137), so that one fade is allowed, drawn natively.
- Kit files: DR-01 owns `src/ui/**` and keeps every existing export's props working; DR-03…DR-07 add what they need in their own feature folders and do not edit `src/ui/**`; DR-08 moves screens onto the new kit.
- Devices: the art-director cards (DR-01, DR-02, DR-08, DR-09) build and run the app to look at their work, since this pass is the milestone for C124. Each device session is time-boxed by the orchestrator, retries a failed run at most once, uses only `emulator-5554` or the iOS Simulator, and leaves the owner's reverse mappings (8787, 8790), local stack and UI-10b worktree alone. The other DR cards stay off devices.
- Server changes are allowed only where the card says so.

### DR-01 Android: Material 3 Expressive foundation

Files: `src/ui/**`, `modules/` (a new Compose module if needed), `app/ui-catalogue.tsx`, `tests/client/messenger/ui/**`, ui.md's Android sections.

Steps:
1. Audit the Android kit against Material 3 Expressive: which components `@expo/ui` 57 offers in Compose (and with which M3 version), and where a local module is needed.
2. Write the Android spec into ui.md: M3 Expressive type scale, shape scale (including the expressive shapes for avatars and icon containers), spacing on the 4 dp grid with screen margins, monochrome colour roles (C135), tonal surfaces, motion, and one rule for bottom action areas (`70eb09af`, `4b642faa`).
3. Build the primitives: top app bars, segmented list groups and list items (leading icon or avatar, one to three lines, trailing text or chevron), section headers, buttons and button groups, FAB, bottom sheets with a drag handle, menus with a selected item, checkbox and radio, a search field, chips, snackbars and progress. Icon containers and avatars centre their glyphs (`3bb43719`). Brand logos for WhatsApp, Instagram and Messenger as vector art (`502409da`, `00866bd0`).
4. Show every primitive in the UI catalogue, light and dark, and check it on the emulator.

Acceptance: the catalogue on the emulator in light and dark, and at the largest text, matches the spec; existing screens still build and their tests pass.

Commit: `Build the Material 3 Expressive kit for Android`

### DR-02 iOS: Simulator bring-up and Liquid Glass spec

Changed by the orchestrator, 2026-10-19 (C138): the owner wants the iOS run to wait until the review's changes are implemented, so the per-screen capture and audit move to DR-09, and this card adds the pairing research.

Files: `ios/**`, `app.config.ts` (iOS keys), `plugins/**` (iOS), `scripts/snapshots/capture.sh` (an iOS path), `.maestro/**` (iOS selectors only), `src/**/*.ios.tsx`, ui.md's iOS sections.

Steps:
1. Build the app for the iOS 27 Simulator from a clean prebuild, with the same e2e stack and fake source as the Android captures, and fix what stops it building or running.
2. Add the iOS path to the NU-18 capture script.
3. Write the iOS 27 and Liquid Glass spec into ui.md (system navigation bar, large titles, toolbars, glass buttons and containers, sheets with detents, menus, inset grouped lists, the search bar, SF Symbols), without per-screen findings.
4. Research the two iOS pairing directions in C138 (a Live Activity with step buttons; a PiP window with one video per step and "next" skipping steps), with sources and lettered options for the owner.

Acceptance: the app builds and starts on the iOS 27 Simulator; the spec and the research recorded.

Commit: `Run the app on the iOS 27 Simulator`

### DR-03 First-run changes from the review

Files: `app/onboarding/**`, `src/features/{account,auth,connections}/**` screens and hooks for first run, their tests; removing Before You Switch from routes and flows.

Steps: every comment the list assigns to first run, except pairing (DR-04): Welcome with the logo and sign-in buttons only; brand logos on How It Works and Importing (DR-01's component, or a local copy until it lands); the avatar's (+) button; Link Apps with a visible Link action and no callout; Link WhatsApp with only the phone number in one joined field with a country picker; Before You Switch removed; Importing shows "n/n messages · n/n chats"; Notifications without the sparkle; First Space aligned like the other pages; one Gift screen with the amount as a large number over "credits", paragraphs split, no heading.

Acceptance: unit tests through each changed screen; the first-run Maestro flow updated for the removed page.

Commit: `Apply the design review to first run`

### DR-04 WhatsApp pairing as a picture-in-picture slideshow

Files: `modules/**` for the pairing PiP (Android activity and, after research, iOS), `app/onboarding/pairing*`, `src/features/connections/**` pairing hooks, their tests.

Steps:
1. Android: opening the pairing page starts the PiP window at once; the window is a slideshow of the six steps in C137 with placeholder graphics, back and next as PiP actions, the code on the last step, and "Return to app" once WhatsApp answers. "Continue in WhatsApp" opens WhatsApp and advances the slideshow. The page itself only points to the window, with the code's copy icon (`781ec1bc`).
2. The linked state: a circle with the WhatsApp logo, centred, spaced like the other pages.
3. iOS: research whether a PiP slideshow is allowed (AVKit custom content and App Review) and record the finding with options for the orchestrator; the iOS build keeps the Live Activity until the owner chooses.

Acceptance: unit tests for the slideshow state; the Android window checked on the emulator by DR-08's art director.

Commit: `Guide WhatsApp pairing with a picture-in-picture slideshow`

### DR-05 Inline suggestions, reply sheet and selection

Files: `src/features/{conversation,suggestions,composer,memories}/**`, `app/reply-sheet.tsx`, `app/chats/**` conversation routes, their tests.

Steps: the comments the list assigns to the conversation: the inline group holding the message and its suggestions as list items, quick send on the first, the faded second opening the sheet; the reply sheet laid out as target message, divider, three suggestions and an "Ask…" input at the bottom with debounced suggestions, the composer kept visible, and the shrink-back gesture; one reply indicator; message memories in a bottom sheet with a drag handle; selection mode with full-width grey, a left checkbox, no extra text and single-line ellipsis; Remember this as a top-level action, Reply in the overflow menu, swipe to reply. Refreshing suggestions uses the existing refine request; each keystroke pause sends at most one request and cancels the one before.

Acceptance: unit tests through the conversation, the reply sheet and selection; the conversation Maestro flow updated.

Commit: `Rework inline suggestions and the reply sheet`

### DR-06 New Space, plans, the Space screen and invites

Files: `app/groups/**`, `app/plans.tsx`, `app/join/**`, `src/features/{groups,billing}/**`, `src/features/sync/**` (the status moving to the Space), server: `API/routes/groups-*.ts`, `API/email/**` (new), `API/env.ts`, `CDB/migrations/0030-*`, `CDB/queries/` for invites and usage status, contracts for invites, `.env.example`, `deploy/secrets.md`, their tests.

Steps: the comments the list assigns to New Space, plans and the Space screen. The plan page is the business's most important page (`dee41091`): the plan icon, features as bullets, a chevron row to compare plans, Restore purchases in the overflow menu. Invites: an invite page shared by Space creation and the Space screen, with an email field, an add button and a removable list; the invites go out when the Space is created or its plan activates; the invite link opens the system share sheet. Server: invitation codes are replaced by invites matched to the invitee's sign-in email, shown in their app (C137), and sent by email through the provider port (C138): a Resend adapter over `fetch`, a durable job enqueued with the Space's creation or plan activation, idempotent per invite, off when no key is set, and no address or body in logs. The Space's sync status says live messages are paused when the monthly quota is used up, even while the import gift runs (C138).

Acceptance: unit, db and e2e tests for the invite change; unit tests through each changed screen; the space Maestro flow updated.

Commit: `Apply the design review to Spaces, plans and invites`

### DR-07 Search, chat settings and settings

Files: `app/search/**`, `app/chat-settings/**`, `app/settings/**`, `src/features/{search,chat-settings,account}/**` screens, their tests.

Steps: group the search page into clear sections; chat settings with headed Memories and Space sections ("View memories", "View space") and a Privacy & Security section holding the chat's privacy actions; settings without the sync status (moved to the Space by DR-06), with the WhatsApp logo and the spacing fixed.

Acceptance: unit tests through each changed screen; the search and settings Maestro flows updated.

Commit: `Apply the design review to search and settings`

### DR-08 Android: Material 3 Expressive on every screen

Deps: DR-01, and each area's structure card before that area.

Runs in parts (orchestrator, 2026-10-19): three code passes in parallel worktrees, each owning its areas' feature folders (A: first run, pairing, settings and chat settings, plus the kit's theme for Google's Settings look on Android; B: chats, forward, conversation, reply sheet, selection, memories, search and sources; C: New Space, plans, the Space screen and invites, after DR-06), then one art-director review on the emulator over every screen. The parts' inputs are listed at the end of the comment list ("Inputs for DR-08").

Steps:
1. Move every Android screen onto the DR-01 kit and the spec, fixing every visual comment in the list (spacing, alignment, icons, text sizes, truncation, grey preview text, shading); the chats list gets the expressive shapes (`44cd59f1`).
2. Review each screen on the emulator in light, dark and the largest text against the comment list and the spec, and fix what does not match before calling it done.

Acceptance: the art director's checklist of every comment, each marked fixed with the screen that shows it.

Commit: `Apply Material 3 Expressive to every Android screen`

### DR-09 iOS: Liquid Glass on every screen

Deps: DR-02, and DR-03…DR-08 all merged: the owner wants the iOS run to start only once the review's changes are implemented (C138). DR-08 is done (main d96c67f3), so the iOS run starts now.

Steps:
1. Capture every screen on the iOS 27 Simulator and audit each one against the DR-02 spec.
2. Apply the spec to every iOS screen, using system components and glass only where ui.md allows it, and review each screen on the Simulator in light, dark and the largest text.

Acceptance: the art director's checklist per screen.

Commit: `Apply Liquid Glass to every iOS screen`

### DR-11 iOS: pairing guidance shown (Live Activity captured, PiP prototyped)

Changed by the orchestrator, 2026-10-21 (C139): the owner wants to see both directions before choosing: "i just want to see live activities & pip shown in the artefact/screenshots". Runs after UL-07b (the iOS dev client), as a serialised native change.

Steps: capture the existing pairing-code Live Activity on the iOS 27 Simulator (lock screen, Dynamic Island compact and expanded, light and dark); build a working prototype of an iOS picture-in-picture guide for DR-04's six steps (one short video per step, generated from the step placeholders; next and previous skip steps; the last step shows the code), started from the pairing page; capture it in light and dark; push every frame to the board beside Android's PiP. Do not remove or change Android's guide.

Acceptance: unit tests for the step state; the frames on the board; the owner chooses a direction after seeing them.

Commit: `Guide WhatsApp pairing on iOS`

### DR-12 Ask refreshes all three suggestions

Added by the orchestrator, 2026-10-19, from DR-05: the reply sheet's "Ask…" refreshes the suggestions as the user types (C137), but the refine job returns one revised text, so only the first of the three changes.

Steps: the refine job returns three options for the target message under the user's instruction, as the suggestion job does (same model and prompt rules, AP-18; `bun run eval` thresholds hold); the contract and the client's `useRefinement` show all three; a superseded ask's job is cancelled on the server when the client aborts, so typing does not run up model jobs.

Acceptance: unit and e2e tests for the three options and the cancel; eval thresholds pass.

Commit: `Return three options from Ask`

### DR-13 Android polish left by the emulator review

Added by the orchestrator, 2026-10-19, from DR-08's emulator review: what it found short of ui.md §1.10 but could not fix inside its time box.

Steps:
1. Chats takes the large title of ui.md §3.12 on Android.
2. Sheets use surfaceContainerLow (#F4F4F4 light) instead of white or the page colour.
3. The selection overflow menu uses M3 Expressive corners (16 outside), drawn by the kit menu instead of the router's.
4. The plan page shows Compare plans above the terms at first view.
5. A Space on a pilot grant names its plan in the plan row instead of "Plan" (`ac76e4e4`).
6. The fake source (fakeconnector build tag only) can hold the WhatsApp link for a configurable delay, so the pairing PiP window and its slides can be captured (`2bfc1eec`, `781ec1bc`).

Acceptance: unit tests for each; the window and the screens checked in DR-10's capture run.

Commit: `Finish the Android polish from the emulator review`

### DR-15, DR-16, DR-17 Fixes from the second review

Added by the orchestrator, 2026-10-19, from the owner's 37 comments on the two-platform review page (list and owners in `docs/scratch/design-review/2026-10-19-round2-comments.md`). DR-15 is the iOS art director's (the Simulator; glass that follows dark mode, native Space tabs, the welcome buttons, search, sheets, the New Space flow as pushed pages); DR-16 is the Android art director's (the emulator; native M3 tabs, a richer M3 Expressive chats page modelled on M3 Expressive messaging apps, Forward, menus, the welcome button, importing spacing); DR-17 is shared structure without a device (the reply sheet with the message floating above it and a native Ask input that hides the composer, native checkboxes in the chats picker, gift, notifications, Space titles). Each recaptures only the screens it changed, into `docs/scratch/design-review/captures/`.

Commits: `Apply the second review on iOS`, `Apply the second review on Android`, `Apply the second review to shared screens`

### DR-18 iOS follow-up: bubble overlap and the reply sheet captures

Added by the orchestrator, 2026-10-19, from DR-15: at the largest text an incoming bubble's iOS context-menu host is shorter than its content, so bubbles overlap (`f8ae4b83`); and DR-15's stack account never imported history, so the reply sheet, the memory sheet and memory sources could not be shown on iOS. Steps: size the native host from the bubble's measured React Native height; complete first run with the fake WhatsApp link so chats import; push the reply sheet (expanded, ask, collapsed strip), the memory sheet and search results with sources to the live board in light, dark and the largest text.

Commit: `Fix the iOS bubble overlap at the largest text`

### DR-19 The reply sheet lift lands on the sheet edge on iOS

Added by the orchestrator, 2026-10-19, from DR-18: on iOS at default text the first lift scroll misses the sheet edge by the height of the inline suggestions that vanish when the sheet opens (about 176 pt with the Mei message; opened from the top it scrolls to blank), and with the keyboard up the message slides under the sheet. `anchor.ts`'s `lifter.hold` scrolls with the row's layout from before the suggestions were removed. Steps: re-hold once after FlashList commits the new layout (guarded so it cannot loop) and keep the message on the edge through keyboard changes; check on the iOS Simulator and the Android emulator; fix `first-run.yaml`'s Select All step for the iOS selection circle.

Commit: `Land the reply sheet lift on the sheet edge`

### DR-20 "Some memories could not be read" in search

Added by the orchestrator, 2026-10-19, from DR-18: on the e2e stack, search shows "Some memories could not be read" while the API logs `memory.searched` returning 5 results with status 200, and no bubble shows a memory sparkle. Steps: reproduce headless against the e2e stack, find why the client marks the memory search failed (a response the client's contract refuses, a second Space's request failing, or a read of memory bodies), fix the cause, and add the regression test.

Commit: `Read memories in search again`

### DR-21 Memory reads: 503 answers and the iOS memory sparkle

Added by the orchestrator, 2026-10-20, from DR-20's findings. (1) The server answers `tenant_unavailable` and `search_unavailable` with 503, but the client's `routeOutcome` throws on every status of 500 or more, so the typed `unavailable` branch of `searchMemories` and `readMemory` is dead for real answers and a transient 503 leaves search in its error state; client tests scripted those kinds at 200 and missed it. Map a 503 that carries a known body to its typed outcome, and test with real statuses. (2) On the iOS stack no bubble showed its memory sparkle although `by-sources` answered `sources` 16 times; check whether DR-18's context-menu host change hides the sparkle, fix it, and push the timeline and the memory sheet to the board. (3) Log memory search under its own route name, not `/v2/memories/:memoryId`.

Commit: `Show unavailable memories as unavailable`

### DR-22 The reply sheet lift on Android lands on every open

Added by the orchestrator, 2026-10-20, from the Android check of DR-19: on the emulator (release build of a27d6bce) the lift missed on the sheet's first open in 4 of 11 runs (the message under the sheet, an older one at the edge), while Ask with the keyboard up hit every time. A timing race in `conversation/hold.ts` on Android (FlashList's commit order, the 3-hold cap, or the sheet's own layout arriving after the last hold). Steps: reproduce on an Android dev build, log the hold's inputs per frame, make the first open land every time (20 runs in a row), and keep iOS correct.

Commit: `Land the reply sheet lift on every open on Android`

### DR-23 Suggestions from any tab; no stale reply strip after a restart

Added by the orchestrator, 2026-10-21, from the DR-22 proof run, with the owner's answer: "a chat in a Space shows its suggestions whichever tab it's opened from, and a reply strip shouldn't linger after a restart. Fix both." Found: the same chat opened from the All tab shows no inline suggestions (they appear only when opened from its Space's tab), and a reply strip from an earlier session survives an app restart (DR-18a saw it too). Steps: derive the chat's Space from the chat itself, not from the tab it was opened from, wherever suggestions and the reply sheet are fetched; clear the reply target on restart (a draft's text may persist, its reply strip may not), or reconcile it with the live sheet state; unit tests for both; a device check on Android.

Commit: `Show a chat's suggestions from any tab`

### DR-10 Both platforms captured for the next review

Steps: update the Maestro flows for the new flows; capture every screen on Android and iOS in light, dark and the largest text; publish the review page with both platforms side by side for the owner's comments.

Acceptance: the review page published and shared with the owner.

Commit: `Capture both platforms for design review`

## UI library track (C139)

Added by the orchestrator, 2026-10-21, from the owner's maintenance-break message and the 59 round-3 comments.
**Read [ui-library.md](../architecture/ui-library.md) (the RFC), ui.md §0, the [UI library ledger](ui-library-ledger.md)
and AP-24 before any UL card.** The ledger names, for every duplicate cluster and round-3 comment, the owner that fixes
it and the cards that finish it.

Rules for every UL card:
- **Kit cards** build one family of components for iOS and Android together, each with a catalogue page and contract
  tests, in the kit folder the card names (RFC §5.1). One card writes a kit folder at a time. Old exports stay as
  deprecated aliases until UL-30.
- **Screen cards** move their screens onto the kit and the screen templates, on both platforms. They add no styling,
  no platform branch and no local copy of a kit job; a missing variant goes into the kit in the same change, in the
  folder the orchestrator assigns. They delete the feature-local copies the ledger lists, remove their files from the
  UI ratchet, and rewrite tests that pin a screen's look.
- **Native code** lands only in UL-07. After it, each platform has one dev client and every other card is JavaScript
  only; a card that finds it needs native code stops and asks the orchestrator.
- **Captures.** A kit card's gate is its own catalogue pages on both platforms in light; a screen card's gate is its
  screens on both platforms in light. Dark, the largest text and every screen using a changed component are captured
  in one batch at the end of each phase. Device use goes through `docs/scratch/agents/bin/device.sh` (one slot per
  platform), under the owner's 2-minute loop instruction (C139, agents.md step 7).
- **Briefing:** `docs/scratch/agents/ul-briefing.md`.
- **Gate** as C116 (related tests and static checks); the UI ratchet may only shrink.
- **Paused:** DR-10 is replaced by UL-31; DR-11 waits for UL-24 and the owner's answer (RFC §11.2); DR-12 is
  unchanged (owner step for paid evals).

### UL-01 App rules written through ui.md

Files: `docs/requirements/ui.md`, `docs/architecture/ui-library.md`.

Steps: bring every ui.md sentence that contradicts §0 in line with it (card and segment tones in §1.2 and §1.10, the
shadow rules in §1.6 and §1.10, search placement in §3 and §6.9, glass in content in §6.2 and §6.5, single choice on
iOS, Space tabs, back titles, the row-title style in §1.3), each pointing to its rule. No code.

Acceptance: a reviewer reading ui.md alone finds no instruction that §0 overrides.

Commit: `Write the app rules through ui.md`

### UL-02 Theme v2: roles

Files: `src/ui/theme/**`, theme tests under `tests/client/messenger/`, `docs/requirements/ui.md` §1.2, §1.3, §1.10
tables.

Steps:
1. A private reference palette per platform; public semantic roles (RFC §5.5): the surface ladder with its screen and
   modal contexts (R-1), pure greyscale greys on both platforms (R-2), text, accent, status, lines, state and scrim.
2. Type styles with their React Native style, Dynamic Type ramp, SwiftUI text style and Compose typography, and
   `nativeFont(style)`; `strong` as a weight variant.
3. Spacing scale and layout roles; radius roles (one corner helper); size roles for icons, avatars, tiles and
   controls; motion roles; no elevation beyond `none` and the scrim (R-9).
4. Today's token names become deprecated aliases resolving to roles, so every screen keeps building.

Acceptance: theme tests for contrast pairs, the ladder order in both contexts and both schemes on both platforms,
greyscale on both platforms, touch targets and Dynamic Type.

Commit: `Give the theme semantic roles`

### UL-03 Lint rules and the suppressions ratchet

Files: `tooling/eslint/ui-*.mjs` (new), `eslint.config.mjs` (this card may edit it: one import and one block),
`eslint-suppressions.json` (new), `scripts/guard.ts`, `scripts/guard-checks.ts`, rule and guard tests.

Steps:
1. The rules of RFC §9.2 (`ui/allowed-imports`, `ui/no-style`, `ui/no-platform-branch`, `ui/no-native-ui`,
   `ui/no-styling-constants`), each its own rule id, for `app/**` and the `.tsx` files in
   `src/features/*/{screens,components}`, kept in their own module so the config stays under 400 lines and the
   existing `no-restricted-syntax` block is untouched.
2. Today's violations go into ESLint's bulk suppressions; the guard's ratchet check fails when a suppression count
   grows.

Acceptance: lint and guard green on today's tree; a test file with each banned pattern fails its rule; a grown
suppression count fails the guard.

Commit: `Hold feature code to the UI library`

### UL-04 Catalogue pages, the Kit board and the usage script

Files: `app/ui-catalogue/**`, `src/ui/catalogue/**`, a catalogue coverage test, the scripts in
`docs/scratch/agents/bin/`.

Steps: one route per kit component (`ui-catalogue/<component>`) showing every variant and state, from one registry per
kit folder; a test that every export of `src/ui/index.ts` has a page (today's gaps on a shrinking allowlist);
`kit-shots.sh` captures every page on a platform and pushes it to a Kit section of the board; `kit-usages.sh
<Component>` lists the screens that render a component, from imports.

Acceptance: today's kit on the Kit board for both platforms (the "before").

Commit: `Give every kit component a catalogue page`

### UL-05 Shared helpers (`src/lib`)

Files: `src/lib/**` (new), the feature helpers it replaces, their tests.

Steps: the modules of RFC §8.1: `usePagedRead`, `format`, `names` and `network` (with `matchesQuery`), `copy`,
`platform` (haptics, clipboard, share, `PLATFORM`, `store`, `platformText`, opening system settings); move every call
site. Existing modules (`src/api/query.ts`, `src/api/routes.ts`, `src/timers.ts`, `src/api/foreground.ts`) stay.

Acceptance: ledger rows DL-01, DL-13…DL-16, DL-18, DC-31, DC-32, DC-34 closed with their `rg` counts at one owner;
unit tests for each module; related tests green.

Commit: `Add the shared helper library`

### UL-07 Native groundwork and the dev clients

Files: `modules/material-expressive/**`, a new iOS module under `modules/` only if step 3 needs it, `app.config.ts`
plugins if needed, their tests.

Steps:
1. Android: sized M3 Expressive buttons and icon buttons; the Expressive menu's items with icon, checked, destructive
   and groups; a 48 dp search field (the `@expo/ui` search bar if it can be sized, else a field in the module).
2. Measure the iOS system header (large title, stacked search, the gap to content) on the Simulator, and record the
   numbers for UL-02's header roles.
3. iOS: try removing the long-press preview's shadow through UIKit's preview parameters in a small module; record
   yes or no with a screenshot.
4. Record whether `material3` 1.5.0-beta01 would be compatible with `@expo/ui` 57.0.23; do not upgrade.
5. Build one dev client per platform and install it on the emulator and the Simulator.

Acceptance: module tests; screenshots of each native addition on its platform; both dev clients running.

Commit: `Add the native pieces the UI library needs`

### UL-07b iOS dev client and the long-press shadow spike

Split from UL-07 by the orchestrator, 2026-10-21: free disk fell to about 3 GiB (14 GiB of swap under memory pressure), and the iOS build needs 4–5 GiB. Runs when free disk is at least 5 GiB, with no other native build.

Steps: UL-07 steps 3 and 5 for iOS: the long-press preview shadow spike (a small local module, yes or no with a screenshot) and one iOS development client built for the Simulator (arm64 only) and installed; the native-lab page captured on iOS; build outputs deleted after. Added after UL-11 (2026-10-21), so one build per platform covers them: Android pill-shaped (full) chips for ChipBar (R-7), ButtonView full width, busy spinner and a spoken label, IconButtonView spoken label, and disabled items in MenuButtonView; then UL-11's Compose fallbacks move onto them. Added after UL-13, UL-14 and UL-20: the module's UriIcon redecodes when its uri changes (then drop UL-13's JS arrow overlay); MenuButtonView takes a labelled trigger, disabled items and a keep-room flag; ContextPreview takes groups as inline sections, a picked state and disabled items; SearchFieldView gains a focus command (Compose on Chats raises the keyboard again); unselected FilterChips without the outline, on a quiet grey fill (WhatsApp's pills); TabRow.kt deleted.

Acceptance: the iOS dev client running on the Simulator; the spike's answer recorded.

Commit: `Add the iOS dev client pieces the UI library needs`

### UL-08 Kit skeleton: types and stub facades

Files: `src/ui/{primitives,controls,lists,fields,overlays,identity,feedback,screens,patterns,domain,hooks}/` (new),
`src/ui/index.ts`, `src/ui/jobs.ts`, `src/lib/index.ts`, catalogue registries.

Steps: every public component of RFC §7 gets its prop types and a facade that renders today's nearest kit component
(or nothing, for new ones), exported from `src/ui/index.ts`, which exports no theme, platform or scale; one catalogue
registry per folder; `jobs.ts`. Phase 1 cards then fill the facades in parallel.

Acceptance: typecheck, knip and the catalogue coverage test green; the barrel's exports match RFC §7.

Commit: `Lay out the UI library's public API`

### UL-10 Primitives

Files: `src/ui/primitives/**`, `src/ui/icons.ts`, `src/ui/symbols.ts`, their catalogue pages, contract tests.

Steps: Text and NativeText (styles, tones, `strong`), Icon (size roles), Surface with SurfaceContext (levels, the
modal context, scrim), Box and Stack (role-only layout), Touchable (pressed, disabled and busy state layers; one
disabled look) (RFC §7.1); kit components move onto them.

Acceptance: contract tests; Kit board pages for each on both platforms; DC-22 (kit part), DC-23, DC-24, DC-30 closed.

Commit: `Build the kit's primitives`

### UL-11 Buttons, links, bar actions and pills

Files: `src/ui/controls/**`, the button, chip and tab components they replace, `src/ui/shell/BarButton.tsx`, their
catalogue pages, contract tests.

Steps: Button, IconButton, LinkText, bar actions with the back rule, ActionArea, Chip and ChipBar (RFC §7.2; R-3,
R-4, R-7, R-8); the form row's end button becomes a Button; glass chips in one GlassEffectContainer.

Acceptance: contract tests; Kit board; DC-01, DC-02, DC-03 (kit part), DC-15, DC-16, DC-36 closed in the kit.

Commit: `Build one button family and the pill bar`

### UL-12 Rows, lists and choice

Files: `src/ui/lists/**`, `src/ui/form/**` (the native renderer), the row and mark components they replace, their
catalogue pages, contract tests.

Steps: RowContent, Row (virtualised, with densities), FormRow and FormSection (native), ListSection, SelectionMark
(R-5), PagedSection on `usePagedRead`, ListStatus, EmptyState (RFC §7.3); no `custom` slot; the iOS Form background
follows R-2.

Acceptance: contract tests for each renderer; Kit board; DC-05, DC-06, DC-08, DC-09 closed in the kit.

Commit: `Build one row for every list`

### UL-13 Fields and search

Files: `src/ui/fields/**`, the field and search components they replace, their catalogue pages, contract tests.

Steps: TextField, MessageInput, SearchField with its placements and active state (R-6; RFC §7.4), AddressField,
PhoneNumberField.

Acceptance: contract tests; Kit board, including the active search state on both platforms; DC-04 (kit part), DC-17
closed in the kit.

Commit: `Build one text field and one search field`

### UL-14 Menus, sheets and the dialog service

Files: `src/ui/overlays/**`, the menu, sheet, dialog and snackbar components they replace, the app root, their
catalogue pages, contract tests.

Steps: Menu (and IconButton's menu form), ContextMenu (with UL-07's shadow answer), InfoPopover, Sheet (title on both
platforms, modal surface context, scrim, no shadow; on iOS the form sheet dims at every detent, R-9), `dialogs` and `snackbar` mounted once (RFC §7.5).

Acceptance: contract tests; Kit board; DC-11, DC-12, DC-13, DC-14, DC-38 closed in the kit.

Commit: `Build one menu, one sheet and the dialog service`

### UL-15 Identity and feedback

Files: `src/ui/identity/**`, `src/ui/feedback/**`, the components they replace, their catalogue pages, contract tests.

Steps: Avatar (size roles, network badge at the corner, removable, add badge, ring from SurfaceContext), IconTile and
HeroIcon (size roles, hero shape on both platforms), Badge, Callout (with a media slot), Progress, Spinner,
StepProgress (RFC §7.6, §7.7).

Acceptance: contract tests; Kit board; DC-10, DC-18, DC-19, DC-33 closed in the kit.

Commit: `Build the identity and feedback components`

### UL-16 Screen templates and the header stack

Files: `src/ui/screens/**`, `src/ui/shell/**`, `src/ui/form/FormScreen.tsx`, `app/**` layouts, their catalogue pages,
contract tests.

Steps: ScreenHeader (bar, large title, search, pill bar, layout roles; R-6, R-8; Android's large title drawn in
content and collapsing into the toolbar), ListScreen, FormScreen, SheetScreen, FlowPage (replacing FirstRunPage and
StepFrame), SelectionBar, ActionArea placement (RFC §7.9). Header roles from UL-07's Simulator measurement (iOS 27, default text): title baseline to the search field's top 16 pt, search field 44 pt, search field to content 10 pt, title baseline to content 16 pt without search; Android uses the same gaps around its 48 dp field. The stacked iOS search stays visible at rest only with `hideWhenScrolling={false}`.

Acceptance: contract tests; Kit board pages of each template on both platforms; DC-20 (kit part), DC-21 closed.

Commit: `Build the screen templates`

### UL-17 Shared patterns

Files: `src/ui/patterns/**`, the illustration parts moved from `src/features/auth`, their catalogue pages, contract
tests.

Steps: ProfileHeader and ActionTiles (R-13), SelectableList with its order and pinned strip, ChoiceCard, CodeDisplay,
IconList, SearchablePickerSheet, illustration parts (RFC §7.8).

Acceptance: contract tests; Kit board; DC-26, DC-27, DC-28, DC-37 closed in the kit.

Commit: `Build the shared screen patterns`

### UL-20 Chats on the kit (the pilot)

Files: `src/features/chats/**`, the chats search hooks, `src/ui/domain/chats/**`, their routes and tests.

Steps: the chats page on ListScreen with search at the top and the Space pills (R-6, R-7); iOS on the plain page,
Android keeping its rounded container with the details fixed (RFC §11), the duplicate Android search icon gone, ChatRow in `src/ui/domain/chats` on Row with the chat
density; suppressions for these files pruned. The first screen on the kit: report every API change it needed.
Ledger rows: R3-12…R3-18, DC-07 (chats part), DC-35 (chats part).

Acceptance: screen tests; the chats page in every state on both platforms on the board.

Commit: `Move chats onto the kit`

### UL-21 The conversation and Forward on the kit

Files: `src/features/{conversation,composer,suggestions,media}/**` except the memory sheet, `src/ui/domain/conversation/**`,
their tests.

Steps: the Bubble, Timeline shell, ConversationHeader, Composer, inline suggestions and MediaViewer move to
`src/ui/domain/conversation` under kit rules; surfaces from the ladder; the suggestion's fill button as a quiet
IconButton with an "into the input" icon; the reply sheet on Sheet's surface and scrim; the long-press menu on
ContextMenu; the list inset so the last message sits above the collapsed strip; Forward on SelectableList (single
pick until the owner answers RFC §11.1). Ledger rows: R3-19…R3-23, R3-25…R3-27, DC-07 (forward part), DC-35.

Acceptance: screen tests; every conversation and forward state on both platforms on the board.

Commit: `Move the conversation onto the kit`

### UL-22 Search, Sources and the memory sheet on the kit

Files: `src/features/{search,memories}/**`, the memory sheet in `src/features/conversation`, `src/ui/domain/memories/**`,
their tests.

Steps: search on ListScreen with search at the top, the Messages heading shown, the sort Menu; Sources on
SheetScreen with its title on both platforms and no gap; one MemoryRow for search, sources and the memory sheet; the
memory sheet on Sheet; Row and FormRow take their fill from SurfaceContext so rows inside dark sheets stay lighter than the sheet (UL-17's finding). Ledger rows: R3-24, R3-28…R3-35, DC-25.

Acceptance: screen tests; every search, sources and memory sheet state on both platforms on the board.

Commit: `Move search and sources onto the kit`

### UL-23 Chat settings and Settings on the kit

Files: `src/features/{chat-settings,account}/**`, their tests.

Steps: ProfileHeader with ActionTiles on both platforms; the inline WhatsApp badge beside the subtitle removed (it is
the network badge, not a sync status; the avatar keeps its corner badge); paged sections; Clear as a destructive
Chip; the delete dialog offering only the providers that sign the account in (UL-26). Ledger rows: R3-36…R3-39,
R3-58, R3-59.

Acceptance: screen tests; every settings screen and dialog on both platforms on the board.

Commit: `Move chat settings and settings onto the kit`

### UL-24 First run, linking and pairing on the kit

Files: `src/features/{auth,connections,sync,push}/**`, `app/onboarding/**`, their tests.

Steps: every page on FlowPage; Link as a Button with its icon; the pairing code on CodeDisplay with a Callout (media
slot ready for DR-11's demo); Notifications' primary prominent; back chevron only; the sign-in providers as one
pattern. Ledger rows: R3-01…R3-06, R3-08, DC-29.

Acceptance: screen tests; every first-run page on both platforms on the board.

Commit: `Move first run onto the kit`

### UL-25 New Space, plans, invite and the Space screen on the kit

Files: `src/features/{groups,billing}/**`, `app/groups/**`, their tests.

Steps: every step on FlowPage; Choose Chats on SelectableList with callouts; details with the add badge and a callout;
plans as ChoiceCards with icons and radios; the invite page with AddressField and kit rows; the Space screen's shared
chats with round checks on iOS; Gift with the standard title and the new copy. Ledger rows: R3-09…R3-11,
R3-40…R3-57.

Acceptance: screen tests; every step and state captured on both platforms.

Commit: `Move Spaces onto the kit`

### UL-26 The account says how it signs in

Files: the account route and its contract in `packages/server/api` and `packages/common/contracts`, the client's
account API, tests.

Steps: the account response carries the providers linked to it (from the auth accounts table); the client keeps it.
Ledger row: R3-59 (data part).

Acceptance: an API test for one and two linked providers; client test.

Commit: `Tell the app which providers sign the account in`

### UL-27 Kit polish from the screen cards

Added by the orchestrator, 2026-10-21, from what the screen cards found in the kit. Files: the kit folders named, their catalogue pages and tests; `docs/scratch/agents/bin/` capture scripts.

Steps:
1. SearchField under fast input: adb-typed letters were dropped on Android ("lycheee" arrived as "lcyc") under load; write a unit test that types quickly through the echo logic and fix it if the logic drops input (not only load).
2. The search scope control truncates ("Messag…") beside Sort at the largest text: let Sort move to its own line at large text sizes.
3. The fact Chip's fill is the screen's inset tone inside sheets: take it from SurfaceContext.
4. A page's own back action on Android sits about 18 px in from the system back (useBarActions): align it.
5. Captures: hide the dev build's floating tools button for shot.sh and kit-shots.sh.

Acceptance: unit tests for 1–4; the affected Kit pages recaptured on Android.

Commit: `Polish the kit from the screen cards`

### UL-30 Remove the old kit

Steps: delete the deprecated aliases and dead kit components, empty the suppressions file, apply the value rules
(no numbers, colours or token arithmetic) inside `src/ui` outside the theme, close the last ledger rows of phases 0–2.

Acceptance: suppressions file empty; lint and guard green; related tests green.

Commit: `Remove the old kit`

### UL-28 Icons follow their text (C142)

Added by the orchestrator, 2026-10-27, on the owner's authorization: icons were sized by where they sit, not by the
text beside them (Android buttons drew 24 dp glyphs beside 16 sp words, about 1.5×; small buttons 20 beside 14;
chips 18 beside 14; iOS buttons 22 beside 17), Android icons ignored the font scale, and several kit pieces set their
own glyph sizes (the Ask field's 24, `controls/look.ts`'s 24, the sparkle's 14, native hosts picking numbers).

Steps: split the icon roles into two kinds in `theme/sizes.ts`. An icon beside words (inline, in a labelled button,
in a small button, in a chip) is 1em of the type style of those words and grows with them on both platforms (on
Android with the same non-linear curve as the text). An icon on its own (an icon button, a bar button, a row's
leading glyph, a hero glyph, a tile's glyph) takes one standalone size per platform (iOS 22, Android 24; hero and
tiles keep their roles) and grows with text on both platforms. Every glyph in the kit, React Native or native host,
reads a role: the native helpers take a role, not a number, so no size can be passed from outside the theme; the
bypasses above go. Catalogue: an Icons page showing every role beside its text at default and largest text, both
platforms. Tests: the ratio of glyph to text per role on both platforms, and growth with the font scale.

Acceptance: no icon size outside `theme/`; contract tests for the roles; the Icons catalogue page captured on both
platforms.

Commit: `Size icons by the text beside them`

### UL-32 The art director passes the app before the owner sees it (C142)

Added by the orchestrator, 2026-10-27 (C142). Steps: an Opus art director (design only, artistically pedantic;
briefing `docs/scratch/agents/ad-briefing.md`) reviews UL-31's captures: contact sheets of the whole app per platform
and look first (consistency across screens), then every screen and kit page at full size (precise details). Each
finding names its owning kit component or theme role, its frames and a fix; the orchestrator cuts fix cards at those
owners, the screens are recaptured, and the art director reviews again until it passes the app. Only then is the
board published for the owner.

Acceptance: the art director's PASS on the final captures, with its findings and their fixes recorded in the UI
library ledger.

Commit: none of its own (fix cards commit their changes).

### UL-33…UL-37 Art director round 0 fixes (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 0 (docs/scratch/design-review/ad/review-0.md:
9 critical, 79 major, 30 minor). Five cards, one kit area each (briefing docs/scratch/agents/ad-fix-briefing.md):
theme and type (UL-33), controls and glyphs (UL-34), fields, lists, patterns and identity (UL-35), screens and flows
(UL-36), conversation and overlays (UL-37). Each fixes its findings at the owner, on both platforms, checks them on
the devices, and reports; the art director re-reviews after the merges (UL-32).

Acceptance: the findings of the card's area done in code, the gate green; the art director's re-review decides.

Commits: `Fix the art director's round 0 in <area>`.

### UL-38 Art director round 0: native views (C142)

Added by the orchestrator, 2026-10-27: the round 0 findings the five cards could not fix in TypeScript. Files:
`modules/context-preview/**`, `modules/material-expressive/**`, and the kit components that pass them props. Steps:
the iOS long-press preview hides its source while the menu is open, clips to the bubble's four corner radii and shows
reactions as a palette section (AD0-20, AD0-21); Android menus are one group with dividers, no creased or cut-off
shadows (AD0-25); iOS symbols take the weight of the label beside them (AD0-9); the iOS segmented control's titles
grow with Dynamic Type (AD0-75); an Android pill's count sits in its own slot (AD0-38); Android native buttons draw the
kit's disabled fill; the conversation bar has no lighter band (AD0-51); Android sheets open at their content height
and keep the handle below the status bar (AD0-103, AD0-116); content under the floating action area fades at the
scroll edge (AD0-104). Each fix is checked on both dev clients, rebuilt from the card's tree.

Acceptance: the findings done in native code or the screen templates, the gate green, both dev clients rebuilt; the
art director's next review decides.

Commit: `Fix the art director's round 0 in the native views`

### UL-39, UL-41…UL-44 Art director round 1 fixes (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 1 (docs/scratch/design-review/ad/review-1.md:
FAIL, 9 critical, 32 major, 43 minor open; 58 of round 0's findings fixed). Five cards by kit area, as in round 0
(briefing docs/scratch/agents/ad-fix-briefing-1.md): theme, type, catalogue and formats (UL-39), fields, lists,
patterns and identity (UL-41), screens and flows (UL-42), controls and glyphs (UL-43) and conversation and overlays
(UL-44). UL-43 and UL-44 start after UL-38, which changes the same files. Each fixes every critical and major finding
in its list at the owner, on both platforms, and the minor ones at the same owner; the art director reviews again
after the merges.

Acceptance: the card's findings done in code, the gate green; the art director's next review decides.

Commits: `Fix the art director's round 1 in <area>`.

### UL-45 Art director round 1: native views (C142)

Added by the orchestrator, 2026-10-27: the round 1 findings the TypeScript cards could not fix. Files:
`modules/scroll-edge/**`, `modules/context-preview/**`, `modules/material-expressive/**`, and the kit components
that pass them props. Steps: the iOS scroll edge effect draws at rest under the action area (it starts only after a
first scroll today), and the action area goes back from UL-43's opaque band to the fade once it does (AD0-104,
AD0-54); the pinned iOS search field keeps the kit's flat fill when the bar pins it (AD1-26, AD1-1), from a native
observer that also replaces UL-41's re-apply timers in `barFill.ts`; and the native leftovers UL-44 reports. Needs an
iOS dev client rebuild (about 3 GiB free disk).

Acceptance: the findings done in native code, the gate green, the dev clients rebuilt; the art director's next review
decides.

Commit: `Fix the art director's round 1 in the native views`

### UL-46 Art director round 2: controls, theme, feedback, catalogue (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 2. Files: `src/ui/theme/**`,
`src/ui/controls/**`, `src/ui/icons.ts`, `src/ui/symbols.ts`, `src/ui/primitives/Icon*`, `src/ui/feedback/**`,
`src/ui/catalogue/**`, the snackbar (`src/ui/overlays/SnackbarHost.tsx`, `overlays/native/snackbarViews.tsx`).
Steps: the secondary fill reads on an inset grey container (AD2-1); a symbol takes the weight of
the text beside it (AD2-4, AD0-9); the iOS plain snackbar shows its message (AD2-14); the catalogue's on-accent sample,
action area and ScreenHeader pages (AD2-16, AD0-32, AD0-64); the List section page shows Sign out as Settings does
(AD0-98).

Acceptance: the findings done in code with frames, the gate green; the art director's next review decides.

Commit: `Fix the art director's round 2 in controls, theme and feedback`

### UL-47 Art director round 2: lists, fields, search (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 2. Files: `src/ui/lists/**`, `src/ui/fields/**`
except `SearchHeaderIos.tsx` and `barFill.ts` (UL-45), `src/ui/patterns/**`, `src/ui/identity/**`, and the search
feature's screens. Steps: recent searches as a titled section under the scope pills, never over them (AD2-9); at the
largest text a row's trailing value or action moves under its title (AD2-11); one iOS search field look in content
and in the header (AD2-15); the failed paged section row at the largest text (AD0-84).

Acceptance: the findings done in code with frames, the gate green; the art director's next review decides.

Commit: `Fix the art director's round 2 in lists, fields and search`

### UL-48 Art director round 2: screens and flows (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 2. Files: `src/ui/screens/**`, `src/features/**`
(not the search screens or `Message*.tsx`), `app/**`. Steps: AD0-81, AD1-17, AD0-79, AD2-2, AD2-6, AD2-7, AD2-8,
AD2-10, AD2-13, AD2-17, AD0-16, AD0-66, AD0-98 (Settings' half).

Acceptance: the findings done in code with frames, the gate green; the art director's next review decides.

Commit: `Fix the art director's round 2 in screens and flows`

### UL-49 Art director round 2: native views and the conversation (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 2. Runs after UL-45. Files: `modules/**`,
`src/ui/domain/**`, `src/ui/overlays/**`, `src/features/conversation/components/Message*.tsx`. Steps: the iOS reactions
palette as its own capsule above the preview, in the conversation too (AD2-12, AD0-21); the reply sheet shows the
whole message with one scrim (AD1-32); the timeline behind the iOS menu (AD0-20); the iOS segmented control's system
weights (AD2-3); the composer's first line (AD0-52); the chat row's dangling dot (AD0-53); the suggestion chevron
(AD2-5); the Chinese line break (AD1-10); the Android end of a list under the action area (AD0-104) and whatever
UL-45 leaves. Needs dev client rebuilds.

Acceptance: the findings done in code with frames, the gate green, the dev clients rebuilt; the art director's next
review decides.

Commit: `Fix the art director's round 2 in the native views and the conversation`

### UL-50 Art director round 3: screens and flows (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 3. Files: `src/ui/screens/**`,
`src/ui/controls/ActionArea.tsx`, `src/features/**` (not conversation), `app/**`, the catalogue pages in
`src/ui/catalogue/screens/**` and the Action area page. Steps: One Inbox's title clear of its subtitle on iOS (AD0-81);
You're All Set fits above the action area at every text size (AD3-5); the iOS action area ends content with the
page-colour fade Android draws (AD0-104); Plans and the ScreenHeader page keep the large title at the largest text on
iOS (AD1-17); Your Gift's unit under its number, then a paragraph gap (AD3-6); the selection bar clear of the last row
(AD0-65); the ScreenHeader, Action area and Form screen pages show what the screens do (AD3-2, AD2-2).

Acceptance: the findings done with frames from both platforms, the gate green; the art director's next review decides.

Commit: `Fix the art director's round 3 in screens and flows`

### UL-51 Art director round 3: the kit (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 3. Files: `src/ui/theme/**`, `src/ui/controls/**`
(not ActionArea.tsx), `src/ui/primitives/**`, `src/ui/icons.ts`, `src/ui/symbols.ts`, `src/ui/patterns/**`,
`src/ui/lists/**`, `src/ui/fields/**`, `src/ui/identity/**`, `modules/**` (not context-preview), and the catalogue pages
of those folders. Steps: the symbols SwiftUI draws follow the weight rule of ui.md 6.10 (AD3-1); balanced line breaks,
no word alone on a last line, a time never split from its unit (AD3-3, AD0-66); one destructive red on iOS (AD3-4);
"Current plan" off the price's line (AD3-8); the chip bar never rests on a pill boundary (AD3-9); Android's message
field scrolls to whole lines (AD3-10); Android's add tile distinct from the neutral one (AD2-2); the Form section page
shows the decided device rows (AD3-2).

Acceptance: the findings done with frames from both platforms, the gate green; the art director's next review decides.

Commit: `Fix the art director's round 3 in the kit`

### UL-52 Art director round 3: conversation and overlays (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 3. Files: `src/ui/domain/**`, `src/ui/overlays/**`,
`src/features/conversation/**`, `modules/context-preview/**`, and the catalogue pages in `src/ui/catalogue/domain/**`
and `src/ui/catalogue/overlays/**`. Steps: the faded suggestion row at the solid row's height, its glyphs on one column
(AD3-7); one tone and weight for the Fill arrow, inline and in the reply sheet (AD3-1); the chat row's preview never
ends on a separator (AD0-53); the Android Reply sheet sample on its own surface in light (AD3-2); the Media strip
sample's neutral tile (AD2-2); the iOS long-press card and reaction capsule measured against the system menu once main's
dev client is rebuilt (AD2-12, AD0-21, AD0-20).

Acceptance: the findings done with frames from both platforms, the gate green; the art director's next review decides.

Commit: `Fix the art director's round 3 in the conversation and overlays`

### UL-53 Round 3 follow-ups: the scroll-edge crash and the fake chat's reactions (C142)

Added by the orchestrator, 2026-10-27, from the round-3 capture. Files: `modules/scroll-edge/**`,
`modules/connector-runtime/go/**`, their tests. Steps: the iOS app no longer crashes when a screen with a scroll edge
mounts (the Forward screen: SIGSEGV in `ScrollEdgeView.largestScrollView`, walking the views from `didMoveToWindow`
while UIKit is still inserting them); reacting to a message in the fake chat succeeds and the reaction reads back, so
the conversation can be captured long-pressed on a message with reactions (today: "Couldn't react: chat app isn't
reachable", `chat.action kind=react network=whatsapp status=unavailable`).

Acceptance: the Swift fix typechecked, the Go fix with `go test`, the gate green; main's dev clients are rebuilt after
the merge and the capture shows both.

Commit: `Fix the scroll-edge crash and the fake chat's reactions`

### UL-54 The chat row's account whole (C142)

Added by the orchestrator, 2026-10-27: UL-52's fix for AD0-53, which needed UL-51's `lists/Row.tsx`, applied after
UL-51 merged. Files: `src/ui/lists/**`, `src/ui/domain/chats/**`, `src/features/chats/row.ts`, the catalogue samples and
their tests. Steps: the chat row draws the account as its own text, shown whole or not at all, so the preview never
ends on a dangling separator ("~Ben ·…").

Acceptance: the patch applied, its tests and the gate green; the art director's next review decides.

Commit: `Keep the chat row's account whole`

### UL-55 Art director round 4: iOS scroll edges, bars and screens (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 4 and the round-4 capture. Files:
`modules/scroll-edge/**`, `src/ui/screens/**`, `src/ui/controls/ActionArea.tsx`, `src/features/**` (not
conversation), `app/**`, and the catalogue pages in `src/ui/catalogue/screens/**`. Steps: the iOS app no longer
crashes when a scroll edge changes its page's scroll view (SIGSEGV in KVO removal from `ScrollEdgeView.attach`, four
times in the round-4 capture); the scrolled iOS Space collapses its large title and fades its rows under the bar and
the pinned field (AD4-1); every iOS large-title page scrolls one way, with no white band over a grey page (AD4-3); the
iOS Space has no void under its search field (AD4-6); iOS Plans keeps its large title at the largest text (AD1-17);
Create a Space's logos stay on the margin (AD4-13); Choose Chats keeps its callout once a chat is picked (AD4-16);
Android pages end their last line above the gesture handle (AD4-17); the selection bar page's capsule clears a long
list (AD0-65).

Acceptance: the findings done with frames from both platforms, the native fix proven in main's dev client, the gate
green; the art director's next review decides.

Commit: `Fix the art director's round 4 in scroll edges, bars and screens`

### UL-56 Art director round 4: conversation and overlays (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 4. Files: `src/ui/domain/**`,
`src/ui/overlays/**`, `src/features/conversation/**`, `modules/context-preview/**`, `src/ui/theme/states.ts`, and the
catalogue pages in `src/ui/catalogue/domain/**` and `src/ui/catalogue/overlays/**`. Steps: the iOS reactions capsule
takes the menu card's material, and the capsule and card align to the lifted message (AD4-2); the card's multi-line
items and checks-only column as the system's (AD4-14); the iOS timeline rests its last row clear of the composer
(AD4-11); Android selection mode keeps its checkbox on the margin (AD4-12), raises the capsule and bubble above the
band in dark (AD4-18) and keeps the capsule below the bar at the largest text (AD4-19); the composer wraps only at the
pencil (AD4-15); the Reply sheet sample's corners nest (AD4-9); a message's reactions show at rest.

Acceptance: the findings done with frames from both platforms, the native fix proven in main's dev client, the gate
green; the art director's next review decides.

Commit: `Fix the art director's round 4 in the conversation and overlays`

### UL-57 Art director round 4: the kit (C142)

Added by the orchestrator, 2026-10-27, from the art director's review 4. Files: `src/ui/theme/**` (not `states.ts`),
`src/ui/controls/**` (not ActionArea.tsx), `src/ui/primitives/**`, `src/ui/icons.ts`, `src/ui/symbols.ts`,
`src/ui/patterns/**`, `src/ui/lists/**`, `src/ui/fields/**`, `src/ui/identity/**`, `src/ui/feedback/**`, `modules/**`
(not context-preview or scroll-edge), and the catalogue pages of those folders. Steps: the content search field draws
the bar's magnifier (AD4-4); the plan glyphs match optically (AD4-5); the iOS dark destructive fill carries a white
label (AD4-7); Android breaks prose only to avoid a short last line (AD4-8); Requests has its own glyph (AD4-10); the
feature checks and the chip's person take the weight rule (AD3-1); the callout and Android footnotes end without a
word alone (AD3-3); the chip bar never rests on a pill boundary (AD3-9).

Acceptance: the findings done with frames from both platforms, the gate green; the art director's next review decides.

Commit: `Fix the art director's round 4 in the kit`

### UL-58 Art director round 5: iOS scroll edges, Android bars and pickers (C142)

Added by the orchestrator, 2026-10-28, from the art director's review 5. Files: `modules/scroll-edge/**`,
`src/ui/screens/**`, `src/ui/controls/ActionArea.tsx`, `src/ui/patterns/SelectableList.tsx`, `src/features/**` (not
conversation, except `src/features/conversation/components/ForwardPicker.tsx`), `app/**`, and the catalogue pages in
`src/ui/catalogue/screens/**`. Steps: an iOS page at rest at its top draws no scroll edge over its own title or
content, and a page that does not scroll never draws one (AD5-1, critical: One Inbox, You're All Set, First Space, Get
a Nudge, How It Works, Create a Space, Search, the kit's Flow page and Screen header); Android large-title pages
collapse into the small bar with the title and step the bar to its scrolled tone, with no row cut at an invisible edge
(AD5-4); the iOS selection bar's list fades under the capsule through the bottom soft edge and ends above it (AD5-6);
every row that shows a chat shows the chat's own avatar, photo when it has one (AD5-7: chat search, Forward To,
Choose Chats, the Space's shared chats).

Acceptance: the findings done with frames from both platforms, native changes proven in main's dev client, the gate
green; the art director's next review decides.

Commit: `Fix the art director's round 5 in scroll edges, bars and pickers`

### UL-59 Art director round 5: conversation and overlays (C142)

Added by the orchestrator, 2026-10-28, from the art director's review 5. Files: `src/ui/domain/**`,
`src/ui/overlays/**`, `src/features/conversation/**` (not `ForwardPicker.tsx`), `modules/context-preview/**`,
`src/ui/theme/states.ts`, and the catalogue pages in `src/ui/catalogue/domain/**` (not `replySheet.tsx`) and
`src/ui/catalogue/overlays/**`. Steps: the iOS long-press lifts a reacted message with its reactions and hides the
original's whole (AD5-9); Android restores the conversation's whole bar when selection mode ends, however it ends
(AD5-10); the iOS menu card never lands on the composer (AD5-11); Android selection mode keeps the whole capsule below
the bar at the largest text in both appearances, after a reaction too (AD4-19); the menu card's section header and
its offset from the preview as the system's (AD4-14); the iOS snackbar sits on the page's lowest free edge (AD5-5).

Acceptance: the findings done with frames from both platforms, native changes proven in main's dev client, the gate
green; the art director's next review decides.

Commit: `Fix the art director's round 5 in the conversation and overlays`

### UL-60 Art director round 5: the kit (C142)

Added by the orchestrator, 2026-10-28, from the art director's review 5. Files: `src/ui/theme/**` (not `states.ts`),
`src/ui/controls/**` (not ActionArea.tsx), `src/ui/primitives/**`, `src/lib/tie.ts`, `src/ui/icons.ts`,
`src/ui/symbols.ts`, `src/ui/patterns/**` (not SelectableList.tsx), `src/ui/lists/**`, `src/ui/fields/**`,
`src/ui/identity/**`, `src/ui/feedback/**`, `modules/**` (not context-preview or scroll-edge), the catalogue pages of
those folders and `src/ui/catalogue/domain/replySheet.tsx`. Steps: one optical rule for symbols, so no symbol outsizes
its neighbours in a column (AD5-2); a text's last two words are tied only where the pair fits, and message text sets
an even rag at every size (AD5-3); a number keeps its unit on its line (AD5-8); the Reply sheet sample's scrim takes a
lighter tone (AD4-9); the Android chip bar says more follows at its end (AD3-9).

Acceptance: the findings done with frames from both platforms, the gate green; the art director's next review decides.

Commit: `Fix the art director's round 5 in the kit`

### UL-61 Art director checks: scroll edges, bars and screens (C142)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-58..60 (`docs/scratch/design-review/checks/`,
listed in `docs/scratch/agents/followups-round5.md`). Files: `modules/scroll-edge/**`, `src/ui/screens/**` (not
`index.ts`), `src/ui/controls/ActionArea.tsx`, `src/ui/controls/barTakeover.ts`, `src/features/**` (not conversation),
`app/**`, the catalogue pages in `src/ui/catalogue/screens/**`, and a call in `src/ui/domain/conversation/Floating.tsx`.
Steps: the iOS composer dock's soft edge reaches above the field, so nothing runs crisp into the gap above it (major);
a bar takeover counts only the focused screen; the action area lifts the snackbar above its button; the selection
floor's fade starts where the list ends; a first-run page opened by link never shows a route name as its back title;
a dark sheet's scrolled bar stays apart from its raised groups; a person's name is set one way everywhere (number or
contact name as the title, "~name" secondary).

Acceptance: each step passes an art director check (`docs/scratch/agents/ad-check-protocol.md`), the gate green.

Commit: `Fix the art director's checks in scroll edges, bars and screens`

### UL-62 Art director checks: the conversation (C142)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-58..60. Files: `src/ui/domain/**` (not
`Floating.tsx`'s scroll edge call), `src/ui/overlays/**`, `src/features/conversation/**`,
`modules/context-preview/**`, `src/ui/theme/states.ts`, the catalogue pages in `src/ui/catalogue/domain/**` and
`src/ui/catalogue/overlays/**`, and the export lines for `useScrolledBarTone` in `src/ui/screens/index.ts` and
`src/ui/index.ts`. Steps: a message's text and time take the bubble's full inner width, so the largest text sets an
even rag with no word alone; the Reply sheet's short state keeps the sheet's corner radius; the conversation's first
line sits clear of the taller header at the largest text; the Android conversation and selection bars take the
scrolled bar tone when content runs under them.

Acceptance: each step passes an art director check, native changes proven in main's dev client, the gate green.

Commit: `Fix the art director's checks in the conversation`

### UL-63 Art director checks: the kit (C142)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-58..60. Files: `src/ui/theme/**` (not
`states.ts`), `src/ui/controls/**` (not ActionArea.tsx or barTakeover.ts), `src/ui/primitives/**`, `src/lib/tie.ts`,
`src/ui/icons.ts`, `src/ui/symbols.ts`, `src/ui/patterns/**`, `src/ui/lists/**`, `src/ui/fields/**`,
`src/ui/identity/**`, `src/ui/feedback/**`, `modules/**` (not context-preview or scroll-edge), the app's native theme
configuration, and the catalogue pages of those folders. Steps: a list row's trailing date is never clipped at the
largest text (major); the iOS grouped rows draw no seam under their separators (major); the avatar cuts the badge's
ring out instead of painting it; text balances to the narrowest width that keeps its line count, and a short last line
of up to three lines triggers it on both platforms; the Ties sample sits at the bubble's measure; the Android chip bar
fades only while more follows; the Android dark window background is the page tone.

Acceptance: each step passes an art director check, the gate green; Kotlin listed under "Needs a build".

Commit: `Fix the art director's checks in the kit`

### UL-64 Owner feedback 1: the kit (C145)

Added by the orchestrator, 2026-10-28, from the owner's feedback as the art director wrote it up
(`docs/scratch/design-review/ad/owner-feedback-1.md`, OWN-1 … OWN-8; decision C145). Files: `src/ui/theme/**`,
`src/ui/feedback/**`, `src/ui/fields/**`, `src/ui/icons.ts`, `src/ui/symbols.ts`, `src/ui/primitives/**`,
`src/ui/controls/**` (not ActionArea.tsx or barTakeover.ts), `src/ui/patterns/**`, `src/ui/lists/**`,
`src/ui/identity/**`, `modules/**` (not context-preview or scroll-edge), and those folders' catalogue pages. Steps: the
loading convention's kit pieces (`Skeleton` with its line, circle and block, one synced `Shimmer`, `Loader`, `Reveal`,
motion values in `theme/motion.ts`) and a catalogue page that shows each skeleton beside its real component at the
same size (OWN-6); the conversation's three-step ladder as theme roles, replies the lightest in both looks (OWN-4); the
Android scrolled bar one step lighter than the page (OWN-8); the message field holds only its text, and the Ask field's
glyph is one meaning on both platforms (OWN-3); the Insert glyph at about 0.6 em in the secondary label (OWN-5); the
Android snackbar's `inverseSurface` apart from primary (OWN-1). Land the kit pieces and roles first: UL-65 and UL-66
build on them.

Acceptance: each step passes an art director check (`docs/scratch/agents/ad-check-protocol.md`), with the transition
frames, tone samples or glyph crops the check now requires; the gate green.

Commit: `Add the loading convention and the owner's kit changes`

### UL-65 Owner feedback 1: the glass composer, snackbar and suggestions (C145)

Added by the orchestrator, 2026-10-28, from `owner-feedback-1.md`. Files: `src/ui/domain/**`, `src/ui/overlays/**`,
`src/features/conversation/**`, `modules/context-preview/**`, `modules/scroll-edge/**`, `src/ui/theme/states.ts`, and
the catalogue pages in `src/ui/catalogue/domain/**` and `src/ui/catalogue/overlays/**`. Steps: the iOS composer's
field, (+) and send are Liquid Glass in one container, with the bottom soft edge covering the whole composer layer and
the reply strip, and the Android counterpart in M3 (OWN-2); the snackbar is a glass capsule on iOS and the M3
snackbar on the page margins with no shadow on Android (OWN-1); both suggestions carry the same smaller Insert glyph
and both put their text in the field (OWN-5); the timeline, the inline group, the quote and the reply sheet take the
conversation ladder's roles (OWN-4, after UL-64's roles land); the conversation loads without a jump: suggestion groups
reserved at their final size at first paint, reactions and marks in the first paint, the anchor rule, the reply
sheet's waiting rows at their final size (OWN-6, after UL-64's pieces land); the timeline avatar aligns to the bottom of
every message.

Acceptance: each step passes an art director check with its transition frames (10 per second) where it moves or
loads; native changes proven in main's dev client; the gate green.

Commit: `Make the composer glass and the conversation load without jumps`

### UL-66 Owner feedback 1: screens push on tap and load without jumps (C145)

Added by the orchestrator, 2026-10-28, from `owner-feedback-1.md`. Files: `src/ui/screens/**`,
`src/ui/controls/ActionArea.tsx`, `src/ui/controls/barTakeover.ts`, `src/features/**` (not conversation), `app/**`,
and the catalogue pages in `src/ui/catalogue/screens/**`. Steps: a tap navigates within 100 ms to the destination's
skeleton, never holding the pressed row while data loads (OWN-6, the push rule); Chats, search, the Space, Settings
(Chat apps and Devices), Chat Settings and Plans load through the loading convention with nothing moving when data arrives (OWN-6, after UL-64's
pieces land); the iOS header keeps its title centred when the back label is long; the Choose Chats list ends cleanly
under its search field when scrolled.

Acceptance: each step passes an art director check with its load sequence (10 per second); the gate green.

Commit: `Push screens on tap and load them without jumps`

### UL-67 Owner feedback 1, part 2: the conversation (C145)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-64..66 (`docs/scratch/agents/followups-round5.md`,
`docs/scratch/design-review/checks/UL-65-*`, `UL-66-OWN6-push-1`). Files: `src/ui/domain/**`, `src/ui/overlays/**`,
`src/features/conversation/**`, `src/features/composer/**`, `src/ui/fields/MessageInput.tsx`, `modules/context-preview/**`,
`modules/scroll-edge/**`, `src/ui/theme/states.ts`, the call in `app/chats/[chatKey].tsx`, and the catalogue pages in
`src/ui/catalogue/domain/**` and `src/ui/catalogue/overlays/**`. Steps: the reply strip's count in Send's tinted glass, the
strip morphing out of the field with the timeline on the same spring, the field growing to text set as the screen opens,
and the page-tone rule at the conversation's top edge (OWN-2); the conversation loads without a jump: final header and
composer from the first frame (send capability "not known yet" kept apart from "no"), no loading or empty text before
the first local page, suggestion groups reserved at their final size, reactions and marks in the first paint, the
anchor rule, the reply sheet's waiting rows, line breaks fixed after first paint (OWN-6); Android: the second
suggestion's fade to the row's end and one trailing inset, the inline rows on the ladder (OWN-4, OWN-5); the snackbar and
the Android composer checked (OWN-1, OWN-2); "This chat is not on this phone." in the kit's empty-state layout.

Acceptance: each step passes an art director check with its transition frames, tone samples or glyph crops; native
changes proven in main's dev client; the gate green.

Commit: `Finish the glass composer and load the conversation without jumps`

### UL-68 Owner feedback 1, part 2: the kit (C145)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-64..66. Files: `src/ui/theme/**` (not
`states.ts`), `src/ui/feedback/**`, `src/ui/fields/**` (not `MessageInput.tsx`), `src/ui/icons.ts`, `src/ui/symbols.ts`,
`src/ui/primitives/**`, `src/ui/controls/**` (not ActionArea.tsx or barTakeover.ts), `src/ui/patterns/**`, `src/ui/lists/**`,
`src/ui/identity/**`, `src/lib/tie.ts`, `modules/**` (not context-preview or scroll-edge), and those folders' catalogue
pages. Steps: the skeleton options the screens need first (a `PagedSection` skeleton of its final rows, `Skeleton`s for a
plan price and a Space header), committed early; secondary buttons on a raised row keep one elevation direction (Revoke,
Clear); Choose Chats' list ends cleanly under its field; a row's caption takes the full column when nothing is on its
right, and a trailing control does not make its row taller; one glyph for one meaning (Sync status against selection);
native rows set a person's name in two roles; the 2-line search prefers a sentence end; the Insert glyph sized by ink on
Android; the Android chip bar fades only while more follows (Kotlin, needs a build).

Acceptance: each step passes an art director check; the gate green; Kotlin listed under "Needs a build".

Commit: `Finish the owner's kit changes`

### UL-69 Owner feedback 1, part 2: screens load without jumps (C145)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-64..66. Files: `src/ui/screens/**`,
`src/ui/controls/ActionArea.tsx`, `src/ui/controls/barTakeover.ts`, `src/ui/shell/**`, `src/features/**` (not conversation
or composer), `app/**` (not the conversation's call), and the catalogue pages in `src/ui/catalogue/screens/**`. Steps:
Chats reveals its rows in place, draws its pill counts at first paint, and floats its connections notice over the
content; search, the Space, Settings, Chat Settings and Plans load through the convention with nothing moving; the
pushed page takes its destination's tone; a first-run page opened by link over Search no longer jumps; the kit list
screen's loading sample is the loaded layout with skeleton rows.

Acceptance: each step passes an art director check with its load sequence; the gate green.

Commit: `Load every screen without jumps`

### UL-70 Tap to content no slower than before, with the conversation's first paint (C145)

Added by the orchestrator, 2026-10-28. Measured on main (6a4494c5) at 10 fps on iOS: a tapped chat row stays pressed
about 1.0 s before the push (the owner's recording of the 04:00 build: 0.4 s), and the messages arrive about 0.6 s after
the push behind a skeleton (owner's recording: 0.3 s); tap to content is about 1.8 s against 0.8 s. UL-67's branch
(`rebuild/UL-67`, tip 0b1ee894, not merged) draws the conversation's final header, composer and draft from the first
frame and removes the jumps, but its rows arrive about 1.4 s after the push (FlashList's first row report 1.1–1.3 s
after mount; the cause not found). Files: whatever the measurement shows is slow, across `packages/client/messenger/`
(the only card running). Steps: measure at 60 fps (`simctl io recordVideo`, `adb shell screenrecord`) and with the
Hermes profiler where it helps, on both platforms, warm and cold; find what holds the JS thread between the tap and the
push and what delays the rows' first render (suspects to rule in or out: a shimmer driven by React state per frame,
Text's balance pass laid out twice and hidden until it settles, per-row native hosts, the photo cache, the Chats reveal);
fix them so a tap pushes within 100 ms and the first local page of messages shows within 300 ms of the push on the warm
path on both platforms; then bring UL-67's branch in (rebase it onto main, keep its first-paint work) without adding
any delay, and prove the result against the owner's recordings.

Acceptance: 60 fps recordings before and after on both platforms with the numbers; an art director check of the
conversation's opening sequence; the gate green.

Commit: `Make the tap to content fast again`

### UL-71 Owner feedback 1, part 3: the conversation (C145)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-67 and UL-70
(`docs/scratch/design-review/checks/UL-67-*`, `UL-70-*`, `docs/scratch/agents/followups-round5.md`). Files: UL-67's
(`src/ui/domain/**`, `src/ui/overlays/**`, `src/features/conversation/**`, `src/features/composer/**`,
`src/ui/fields/MessageInput.tsx`, `modules/context-preview/**`, `modules/scroll-edge/**`, `src/ui/theme/states.ts`, the call
in `app/chats/[chatKey].tsx`, their catalogue pages). Steps: a reopened chat paints its whole page on the push from its
persisted listing (replyability never reverts, C24), the list-wide skeleton only for a cold open and only after 100 ms,
anything later through the anchor rule and per-element skeletons at their final size; the first local page within 300 ms
of the push on both platforms on the warm path (per-row gesture setup after the first draw, no per-element layout state
in `Skeleton`), measured with production JS; on iOS the strip, the field and the dock in one glass container so the
strip morphs out of the field on one spring with the timeline's inset (OWN-2); the reply strip never cuts the timeline
at the largest text, and the page-tone edge at the top; a scrolled kit page's bar foot is the soft page-tone edge, not
a rule; the reply mark centred on the cap height; "already replied" never wraps the name off; the Memories action takes
its own symbol in the Android selection bar; Android's long-press reveal does not move the pressed message; the
timeline avatar aligns to the message body's bottom; "Start of this chat" follows the header's height. From UL-70's
check (`checks/UL-70-OWN6-open-1`): no blank frame between the skeleton and the page (the skeleton fades out from the
cells' first paint, not the list's first layout); the message list opens at its end with no scroll after mount (Android's
scrollbar flash); Android dark's push to content (1.3 s in one run) measured over three warm runs per look and brought
under main's 0.6 s first; every opening capture includes the chat with a draft.

Acceptance: each step passes an art director check with its transition frames, tone samples or glyph crops; the
timings before and after at 60 fps on both platforms; native changes proven in the dev client; the gate green.

Commit: `Paint the conversation on the push and finish its owner fixes`

### UL-72 Owner feedback 1, part 3: the kit (C145)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-68. Files: UL-68's (`src/ui/theme/**` (not
`states.ts`), `src/ui/feedback/**`, `src/ui/fields/**` (not `MessageInput.tsx`), `src/ui/icons.ts`, `src/ui/symbols.ts`,
`src/ui/primitives/**`, `src/ui/controls/**` (not ActionArea.tsx or barTakeover.ts), `src/ui/patterns/**`,
`src/ui/lists/**`, `src/ui/identity/**`, `src/lib/tie*.ts`, `modules/**` (not context-preview or
scroll-edge), their catalogue pages). Steps: one kit-level reveal for native rows (the hosted skeleton held over the
arrived rows and faded out; no blank or late frame on Android, glyphs with their labels); placeholder rows built from the
real row so heights match (iOS chevron rows, the Revoke pill's width); an avatar's photo fades in over its plate on iOS;
chip placeholders at the pills' widths in every look; the Android chevron slot and tile glyph room proven; raised cards
on the iOS plain page follow one elevation direction (T14); text balanced in its own measure pass so no text paints
and then re-sets (T13), and remeasured when the text size changes while the app runs; a spinner beside text takes the
caption's line height; the large loader's gaps at the largest text.

Acceptance: each step passes an art director check; the gate green; native code listed under "Needs a build".

Commit: `Finish the kit's loading and layout fixes`

### UL-73 Owner feedback 1, part 3: screens (C145)

Added by the orchestrator, 2026-10-28, from the art director's checks on UL-69 and UL-70's profile. Files: UL-69's
(`src/ui/screens/**`, `src/ui/controls/ActionArea.tsx`, `src/ui/controls/barTakeover.ts`, `src/ui/shell/**`,
`src/features/**` (not conversation or composer), `app/**` (not the conversation's call), `src/ui/catalogue/screens/**`).
Steps: Settings, the Space and Plans on UL-68's skeletons with nothing moving (adopt UL-72's native-row reveal once it is
merged); Chats renders once per change, not 5–6 times in the tap's first 700 ms (a minute-stable clock, stable row
callbacks, memoised rows; screens behind the top one frozen), measured with production JS; the iOS header title stays
centred behind a long back label; a snackbar never covers a primary button (the action area's reach lifts it); the
first-run page opened by link over Search never jumps and its back title is the chevron alone; the bar takeover counts
the focused screen only; iOS dark first paint and the search scope row hold their place; the Android kit samples that
are groups draw as groups.

Acceptance: each step passes an art director check with its load sequence; Chats' render count before and after; the
gate green.

Commit: `Finish the screens' loading fixes`

### UL-74 The second suggestion fades out again (C137, C145)

Added by the orchestrator, 2026-10-28, from the owner: "the messages page has regressed AGAIN where it doesn't gradient
fade out the second suggestion". Cause: the fade starts at 70 % of the row's height (`CONVERSATION.group.fadeFrom`, AD3-7,
below the words), and since the ladder (OWN-4) the row is the lightest step fading into the slightly darker bubble, so in
light almost nothing changes. Files: `src/ui/theme/conversation.ts`, `src/ui/domain/conversation/InlineSuggestions.tsx`,
`src/ui/domain/conversation/parts/FadeOut.tsx`, the conversation catalogue page. Steps: the second suggestion visibly
dissolves into the bubble under one gradient that crosses its words (readable at the top, gone at the bottom) at every
text size, the Insert glyph solid above it, in light and dark on both platforms; a unit test holds the fade's start
above the words' baseline.

Acceptance: an art director check of the second suggestion, light and dark, default and largest text, both platforms,
inline in a real conversation and on its catalogue page; the gate green.

Commit: `Fade the second suggestion out again`

### UL-75 Skeletons only where content is missing: the sweep (C146)

Added by the orchestrator, 2026-10-28, from the owner: "please ensure you run a full sweep on the app to ensure skeletons
are as granular as they need to be". Steps: inventory every loading state in the app (each screen, sheet and kit
component that draws a skeleton, shimmer, loader or waiting text): what it covers, where each covered part comes from
(the phone's store, a cache, the network, a model), and whether known content is ever hidden behind a placeholder; write
the table with the fix for each row to `docs/scratch/design-review/skeleton-sweep.md`; the art director reviews it
against C146; each fix goes to the card that owns the file (UL-71 conversation, UL-72 kit, UL-73 screens) and is proven
with its own load sequence.

Acceptance: the sweep table reviewed by the art director; every row fixed or decided, each fix with its art director
check.

Commit: (none for the sweep itself; fixes land under their owning cards)

### UL-76 Tap to push within 280 ms on a quiet host (C145)

Added by the orchestrator, 2026-10-28, from UL-71-OWN6-part7-2, UL-71-FIELD-1 and UL-71-PUSH-1: on both main and UL-71's
branch the tapped Chats row stays pressed 0.3–0.9 s and the push lands 400–1800 ms after touch-down on Android (iOS
430–800 ms), measured while three cards loaded the host. Files: whatever the measurement shows, across
`packages/client/messenger/` (the only card running for its measurement window). Steps: measure on a quiet host (no other
card, no build, no capture running) and on release builds of both platforms, 3 runs per look, on the frames (touch-down,
release, push start, first content), worst run judged; find what holds the main thread or the JS thread between release
and the push (the native sample showed Fabric mount ~124 ms and the navigation transition ~150 ms; the read-ahead must
yield to a press; a press-in signal from the kit Row); fix it so the push starts within 280 ms of touch-down and the row
never sits pressed while the page loads.

Acceptance: the frame table before and after on both platforms on release builds; an art director check of the opening;
the gate green.

Commit: `Push the conversation within 280 ms of the tap`


### AX-01 Pick tests by what changed (C149)

Added by the orchestrator, 2026-10-29, from the owner's approval of `speed-proposal` item 6. Files: `scripts/test-affected.ts`
(new) and its helpers, `package.json` (`test:affected`), `tests/scripts/**`. Steps: build the import graph of the test files
(static imports, re-exports, and the UI tests' string loads such as `load("lists/FormRow.tsx", …)` through
`tests/client/messenger/*.support.ts`), map the changed files (`git diff main...HEAD` plus the working tree) to the tests
whose closure reaches them, always add the tests that read source as text and the changed test files themselves, and run
the selection each file alone, printing the list and its size; `--list` prints only. A change to a support or config file
the graph can't place selects the whole mirrored folder, never nothing.

Acceptance: unit tests of the selector over a fixture graph; for five recent kit, screen and server commits, the selection
and its run time beside the full gate's; a deliberate break in three kit files is caught by the selected tests; the gate.

### AX-02 One dev CLI, `bun tc` (C149)

Added by the orchestrator, 2026-10-29, from `speed-proposal` item 8. Files: `scripts/tc.ts`, `scripts/tc/**` (new),
`package.json` (`tc`), `tests/scripts/**`. Steps: one entry with `--help`, `--dry-run` and defaults that are safe without a
terminal, over the shared tools now in `docs/scratch/agents/bin` (`rec.sh`, `rec-all.sh`, `rec-ios-driver.sh`, `rec-ui.py`,
`device.sh`, `gate3.sh`, `merge-card.sh`, `prune-captures.sh`, `backlog-collect.sh`): `tc up <worktree>` (Metro on a free
port with the e2e flags read from one place, bundle warmed, prints `REC_METRO`), `tc down`, `tc rec`, `tc look`, `tc
devices`, `tc gate [--affected|--full]`, `tc merge`, `tc stack up|status|prepare`, `tc prune`, `tc backlog`. Device ids,
ports and paths in one config module; outputs stay in `docs/scratch`. The XCTest runner is extracted from the installed
Maestro on first use, never committed.

Acceptance: `tc --help` and each command's `--help`; unit tests of argument handling through an injected process runner; a
`tc rec` still and a `tc up` on a real worktree; the gate.

### AX-03 A short AGENTS.md (C149)

Added by the orchestrator, 2026-10-29, from `speed-proposal` item 7. Files: `AGENTS.md`, `docs/agents/**` (new). Steps:
AGENTS.md in about 80 lines: what to read for which task (a table), the task loop, the gate (AX-01), the non-negotiable rules
and product invariants by reference, git; procedures (mailbox, conventions, evidence types, the device loop) move to
`docs/agents/`. Nothing the owner decided is dropped: every rule keeps a home, cited by id.

Acceptance: AGENTS.md under 100 lines; every rule id and owner instruction in the old file found in the new set (a
checked list in the ledger entry).

### UL-31 Both platforms captured for the fourth review

Replaces DR-10. Steps: update the Maestro flows for the new structure; capture every screen and every kit page on
Android and iOS in light, dark and the largest text, after UL-28. The board is published for the owner only after
the art director's pass (UL-32, C142).

Acceptance: the captures and their manifest, and the flows passing on both platforms.

Commit: `Capture both platforms for the fourth review`

### UL-40 The logic track

Runs after the owner's round-4 review. Files: `src/lib/**`, every feature `api.ts` and data hook, `app/**` layouts,
their tests.

Steps: RFC §8.2: query keys and client defaults, `useAccountMutation`, `readyAccountOf`, `callRoute` and one
`SessionError`, `reportError`, `useNames`, `createStore`, `pickset`, `defineFlow`, `mergeStreams`, native scope
helpers, one navigation route table; the rule breaks RB-1…RB-3.

Acceptance: the remaining DL rows and RB-1…RB-3 closed; related tests green.

Commit: `Give features one query and API layer`

## Billing plans track (C134)

Added by the orchestrator, 2026-10-17, from the owner's plan tiers and answers (C134) and research 2026-10-17T20-20-33. Server-authoritative throughout: the app shows store-localised prices but never decides a plan's limits. Paths: `API` is `packages/server/api/src`, `CDB` is `packages/server/common/control-db`, `src/` and `app/` are under `packages/client/messenger/`, `CR` is the connector runtime. UI in these cards uses the native components (C132); screens in NU-11 or NU-12's areas wait for those cards.

### BP-01 Plan catalogue and store slots (C134)

Files: `packages/common/contracts/{plans.ts,http/billing.ts,limits.ts}`, `API/billing/**`, `API/env.ts`, `CDB/migrations/0025-*`, `CDB/queries/{store-subscriptions,store-funding,groups}.ts`, `src/features/billing/**`, `src/features/groups/plans.ts`, `.env.example`, `deploy/secrets.md`, `deploy/stores.md` (new).

Steps:
1. A plan catalogue in contracts: `personal`, `team`, `company` with seats, monthly messages, gift per seat and support level; `enterprise` has no store product.
2. Store slots: product ids `space<N>.<plan>` (Apple: one subscription group per slot, three products each; Google: one subscription product per slot, one base plan per plan). The server maps (store, product, base plan) to (plan, slot) from one env map, replacing the flat allowlists; an unknown product is refused as today.
3. Entitlements carry the plan, its seats and monthly messages, and the store billing period (start and end from the verified transaction or notification; pilot grants carry a plan and use calendar months). An upgrade or downgrade notification changes the plan of the Space the slot funds (Apple: immediate upgrade, downgrade at renewal; Google: the replacement's linked purchase token).
4. The app lists the account's subscriptions, picks the lowest free slot for a new Space, and buys `space<N>.<plan>`; `SubscriptionView` carries the plan; the Plans copy comes from the catalogue (store-localised prices).
5. Operator grants (`scripts/grant-pilot.ts`) take a plan, for staging and enterprise.
6. Keep the money source separate from the plan (C134): an entitlement is funded by a store subscription, an operator grant, or later a Stripe subscription for businesses paying with company accounts. Plans, seats, quotas, periods and the gift read the entitlement, never the store, so adding Stripe later is a new funding source and webhook, not a rework. Do not build Stripe now.

Acceptance: db and e2e tests for the product map, slot choice, upgrade and downgrade per store (fixtures), period fields, and an unknown product; unit tests for the app's slot choice; the step 7 gate.

Commit: `Add the plan catalogue and store slots`

### BP-02 Seat limits (C134)

Deps: BP-01.

Files: `CDB/queries/{group-join,group-invites,group-links}.ts`, `API/routes/groups-members.ts`, `packages/common/contracts/http/groups*.ts`, `src/features/groups/{api,members}.ts`, decisions note on C19 only through C134.

Steps:
1. `commitGroupJoin` (the one join path for invites and links) refuses with `seat_limit` when the Space's members, the owner included, already fill the plan's seats; an invite is refused the same way when sending would exceed it.
2. A downgrade below the member count keeps everyone; joins stay refused until the count is under the limit. The Space's read carries `overSeats` (members minus seats, when positive) so the app can show its banner.
3. The app shows the refusal with an Upgrade action (drawn in BP-05).

Acceptance: db tests for join, link and invite at the limit, a downgrade over the limit, and recovery after someone leaves; the step 7 gate.

Commit: `Limit a paid Space's members to its plan's seats`

### BP-03 Monthly message quota and import gift (C134)

Deps: BP-01.

Files: `CDB/migrations/0026-*`, `CDB/queries/{usage,windows,history-runs}.ts` and a new `space-usage.ts`, `API/commit/{control-effects,apply}.ts`, `API/routes/{windows,history,suggestions,refine,source-changes}.ts`, `API/llm-budget.ts` (shared gate shape only), `packages/common/contracts/http/{errors,history,changes}.ts`, `CR/go/sync/{items,parking,api}.go`.

Steps:
1. A per-Space, per-period counter (`space_usage`: group, period start and end, quota, gift total and used, history and live messages committed, messages reserved), written in the commit batch from the window's committed message count, idempotent per job and attempt.
2. At the five paid enqueue points, the request reserves its message count against the Space's remaining gift (history only) then quota, and refuses with `quota_exhausted` (period end as the retry time) when nothing remains. Reservations are released on failure and settled on commit. Queued and running work is never dropped.
3. The gift is credited once when a Space's first paid period starts: 10,000 messages per seat.
4. A change-feed entry (`group_usage`) tells members' devices when the Space's usage state changes; the Go sync service parks refused work until it (or renewal or an upgrade) arrives, without polling.

Acceptance: db and e2e tests for reserve and settle, gift first for history, exhaustion, a new period, an upgrade mid-period, idempotent replays and two replicas racing; a Go test for parking on `quota_exhausted`; the step 7 gate.

Commit: `Meter memorised messages against each Space's plan`

### BP-04 Quota-aware history import (C134)

Deps: BP-03, FT-03.

Files: `CR/go/sync/{planner,plan_chat,queue,api,setup_facts}.go`, `CR/go/mobile/sync.go`, `packages/common/contracts/{native,http}/**` (history and usage only), `API/routes/history.ts`, `CDB/queries/history-runs.ts`, `src/features/sync/**` (models and hooks only).

Steps:
1. The planner takes the most recently active chats first (today it takes them in map order), so the newest conversations are memorised first, as Importing Chats already promises.
2. The server pauses a Space's history automatically once history has used the gift plus 50% of the period's messages (`history_auto_paused`), leaving the rest for live messages; live windows keep flowing until the quota is spent.
3. Continue (history may use the rest of the period) and Pause and Resume (manual) are API calls on the Space, with device calls to them (none exist today) and the device's history lane following the state.
4. A usage-status model for the app: up to date, analysing latest messages, automatically paused to save usage, manually paused, stopped for insufficient monthly usage, from the Space's usage state and the device's sync status (`readSyncStatus`, bridged but unused today).

Acceptance: Go tests for recency order; db and e2e tests for the auto-pause threshold, Continue, manual Pause and Resume, and exhaustion; a first-run scenario case (FT-02) where a large history auto-pauses at the threshold and Continue resumes it; the step 7 gate.

Commit: `Import the newest history first and pause it to save usage`

### BP-05 Sync status, plans and gift screens (C134)

Deps: BP-02, BP-04, NU-11, NU-12.

Files: `src/features/account/components/settings/**` (a Sync status group), `src/features/groups/{screens,components}/**` (Plans, Subscribe, the banner), `src/features/auth/**` and `app/onboarding/**` (the first-run notice), `src/ui/components/**` (new kit pieces only).

Steps:
1. Plans: Personal, Team, Company with store prices, seats, monthly messages and support; Enterprise "Contact us" (mail link).
2. After a new Space's purchase, the import gift screen ("a cute screen"), with the gift as 10,000 × seats.
3. In the first run, after the first purchase, the owner's notice: "Memorising your account counts against your monthly usage. As a welcome gift, here's 10,000 extra credits to get you up and going with all of your historical messages. Your messages themselves always stay on your phone. Allowing telephone.computer to memorise your account lets it deliver you accurate answers from your friends or clients." with Got it (the count follows the seats).
4. The Space banner when history auto-pauses: Continue or Keep paused, with the usage figures.
5. Settings: a Sync status group per Space with the five states, Resume for paused, Upgrade for exhausted; the seat-limit refusal's Upgrade.
6. Over seats after a downgrade: a permanent banner on the Space (and its Settings row) saying how many members to remove or offering an upgrade, shown to the owner until the count is within the plan; members see that new members can't join.

Acceptance: unit tests through the screens for each state and action; the step 7 gate with `typecheck:mobile`.

Commit: `Show plans, the import gift and sync status`

### BP-06 Store console runbook and enterprise grants (C134)

Deps: BP-01.

Steps:
1. `deploy/stores.md`: the owner's steps in App Store Connect (Developer Program, Paid Applications Agreement, banking, tax, Small Business Program, the slot subscription groups and products, prices, In-App Purchase key, server notifications to staging then production, sandbox testers) and Play Console (payments profile, slot products and base plans, Pub/Sub notifications, service account, license testers).
2. Wire staging's store settings once the owner has created them, and run a sandbox purchase per store on staging.
3. Enterprise: an operator command that grants a Space a plan with custom seats and quota, recorded content-free.

Acceptance: the runbook reviewed by the owner; a sandbox purchase per store on staging (owner step); the step 7 gate for the command.

Commit: `Add the store console runbook and enterprise grants`

### BP-07 Change a Space's plan in the app (C134)

Added by the orchestrator, 2026-10-18, from BP-05: Upgrade opens the plans page, which can only send the person to the store's subscriptions page.

Deps: BP-05; a sandbox purchase per store (BP-06's owner steps) to verify.

Files: `src/features/billing/**`, `src/features/groups/**` (the plans route only), `API/billing/**` only if a replacement needs server handling beyond BP-01's.

Steps:
1. iOS: buy the sibling product in the Space's slot group; StoreKit applies an upgrade at once and a downgrade at renewal (BP-01 already follows both on the server).
2. Android: purchase the new base plan with the current purchase token and a replacement mode (immediate with proration for an upgrade, deferred for a downgrade), through expo-iap.
3. The plans route's current-plan row offers Upgrade or Downgrade per plan, and shows a pending downgrade until renewal.

Acceptance: unit tests for the purchase arguments per store and direction; a sandbox upgrade and downgrade per store on staging (owner step).

Commit: `Change a Space's plan in the app`

## Mobile track

Exit:

- **Emulated:** the Maestro flows (M5) pass on the iOS 26 Simulator and an Android emulator.
- **Physical devices:** on a real iPhone and a real Android phone, a WhatsApp chat shows:
  - live windows syncing to memories
  - background and terminated-state notifications
  - the common suggestion options shown after the actual replies

  This is the minimum runtime evidence in [messenger.md](../requirements/messenger.md). A simulator pass does not stand in for it.

- `MessengerHome.tsx`, `data/ingest.ts` and the sampling code are deleted.

Prerequisites, all owner or environment:

- Go `1.27.1` and `gomobile` on `PATH`. Neither was found in the agent shell on 2026-10-09.
- Xcode with the iOS 26 Simulator. Android SDK and NDK with `ANDROID_HOME` and `ANDROID_NDK_HOME` set (`connector-runtime/scripts/build-mobile.sh`).
- From M0 on: the owner's Firebase project, with FCM credentials in `.secrets/` (C110), and an Android phone or a Google Play emulator. The Apple Developer Program, which iOS push and the App Groups capability need, waits until publication (C112): until then, iOS push is built against a fake APNs server, and iOS physical-device push evidence is blocked.
- For M4: a public HTTPS endpoint for the relay. Fly provisioning is deferred (C73), so this needs the owner's choice.

Rules for every mobile card:

- **Paths:** `CR` is `packages/client/messenger/modules/connector-runtime`.
- **Go:** follows the repository rules (no swallowed errors; logs carry no content). Run `go test -tags sqlite_fts5` on the changed packages from `CR/go` (the tag is required since M1b).
- **React Native:** follows the TypeScript rules, and every server call uses `parseResponse`.
- **No test code in release builds:** test-only code such as a fake connector sits behind a Go build tag that release builds never set (AP-09).

### M0 Android background notification feasibility (FCM)

Executors: orch. Needs the FCM credentials in `.secrets/` (C110) and an Android phone or a Google Play emulator.

Steps:

1. **Android:** an FCM high-priority data message starts work that opens the connector and posts a notification. Compare a `remoteMessaging` foreground service, a `shortService` foreground service and expedited WorkManager, including the Play Console declaration each needs. Measure time to notification with the app in the background, after a swipe-away and after a reboot.
2. **Output:** a dated research note with the measurements and a go/no-go for the Android half of target §10, plus the fallback design if the answer is no-go.

Commit: `Measure Android background notification feasibility`

### M0b iOS notification extension feasibility

Blocked until the owner buys the Apple Developer Program (C112): Push Notifications, and probably App Groups, are not available to a free personal team. Until then, the extension's decrypt path can be unit-tested, and `xcrun simctl push` used for display only.

Steps:

1. **iOS:**
   - Add a Notification Service Extension target and an App Group shared with the app.
   - First establish what the source push carries: does WhatsApp's push to a registered companion include ciphertext the extension can decrypt, or must the extension open a connection to fetch the message?
   - The extension links the Go runtime and opens the real connector store in the App Group container, not a copy: decrypting advances ratchet state, so a copy diverges.
   - Measure on a physical iPhone: peak resident memory against the extension limit (about 24 MB is commonly reported; none is recorded in the repo), time against the roughly 30-second budget, and binary size (the device slice is 93 MB).
   - Show that the app and extension release SQLite locks in the App Group before suspension (avoiding `0xdead10cc` terminations).
   - If it does not fit, measure a slim build that links only the decrypt path.
2. **Output:** extend M0's research note with the iOS measurements and a go/no-go for the iOS half of target §10.

Commit: `Measure iOS notification extension feasibility`

### M1a Go mobile test health

P1-00 found two Go tests in the connector runtime's `mobile` package that fail the same way before and after the move. Logs are in the P1-00 ledger entry.
- `TestWhatsAppSavedLoginReopensOfflineWithReconnectAndFreshPairingGuard` fails 5 runs out of 5: the reopened client is not configured and offline.
- `TestPaidChatTerminalRuntimeListsRetainedBatchAfterReopenWithoutSourceSocket` fails 1 run out of 5: connector close is still pending drain.

`build-mobile.sh` runs `go test ./...` before it regenerates the bindings, so every M card that rebuilds the native binding needs these green first.

Steps:

1. **Find the cause of each failure.** Fix the code if the code is wrong. Fix the test if it asserts something the approved behaviour does not promise, and record why. Do not skip a test or loosen a timeout. If a fix would change reconnect, pairing or close semantics, ask the orchestrator first.
2. **Make the intermittent case deterministic,** with an injected clock or synchronisation, not a sleep.
3. **Add to the default CI selection.** Run the connector runtime's `go test ./...` from `bun run ci`, using the test runner's existing `GO_BIN` and offline Go environment. If it takes more than 30 s, ask before adding it.

Acceptance:

- `go test ./mobile -run '<both names>' -count=20` passes.
- `go test ./...` passes.
- `build-mobile.sh` runs unchanged to completion.
- `bun run ci`

Commit: `Fix the failing Go mobile tests and run the Go suite in CI`

### M1 Native read model

Files: `CR/go/readmodel/*.go`, `CR/go/localmatrix/upgrades/017-read-model.sql`, `packages/common/contracts/native/*.ts`, `scripts/gen-native.ts`, `CR/go/mobile/zz_generated.go`, `CR/ios/ConnectorRuntimeModule.swift`, `CR/android/.../ConnectorRuntimeModule.kt`, `CR/android/build.gradle`, `CR/expo-module.config.json`, `CR/index.ts`.

Steps:

1. **Upgrade 017:**
   - Add the read-model indexes the calls below need. Message text search is M1b.
2. **Reader pool:**
   - Open a second `*sql.DB` read-only (`mode=ro`, WAL) with up to 4 connections. The writer stays at 1 (`mobile/runtime.go`).
   - Reads stop holding `runtime.mu`. They take it only to snapshot the connection and generation, then read through the pool.
3. **Calls** (target §10), all paginated by cursor:
   - `listChats({ cursor, limit })`
   - `readTimeline({ chatKey, beforeSeq, limit })`, using `local_event_chat_sequence`
   - `getProfiles({ refs })`
4. **Change events:** extend `LocalChangeSink` to emit `{ network, connectionId, generation, chatKeys, maxSequence }`, coalesced per chat. Today it sends only `(network, connectionId, generation)`.
5. **One schema:**
   - The native boundary schemas live as ArkType in `packages/common/contracts/native/`.
   - `scripts/gen-native.ts` generates the Go structs and a Go dispatcher `Call(method, json) (string, error)`, and a typed TS client.
   - Swift and Kotlin each expose one `call(method, json)` instead of the current 26 hand-written methods.
   - Move the three read calls now. The other methods move in M3 and M2c, then the old ones are deleted.

6. **Naming (C113).** Rename the Android namespace and Kotlin package `com.telephone.connectors` to `computer.telephone.connectors` (Gradle `group` and `namespace`, `expo-module.config.json`, and the `com.telephone:connector-runtime-go` artifact coordinates). Upgrade 017 also rewrites the persisted identifiers: Matrix server name `telephone.local` to `telephone.computer.local`, and bridge ids `telephone-<network>` to `telephone-computer-<network>` in the runtime's and the bridge's tables. A Go test upgrades a pre-017 fixture database and finds no old identifier left.

Acceptance:

- **Go tests:**
  - readers do not block while a send or upload holds `runtime.mu`
  - change events carry the right `chatKeys`
- **Go benchmark on 100,000 events:** `listChats` p95 under 50 ms and `readTimeline` p95 under 30 ms on the host. Record the numbers in the ledger.
- **TS contract test:** the generated TS client round-trips every method through a fake native module.
- `bun run typecheck:mobile` and `build-mobile.sh` pass.

Commit: `Add the native read model and generated bridge`

### M1b Device message search

Tokenization follows C105 and the shared vectors in `tests/fixtures/search-tokenization.json` (P3-05b); whichever of M1b and P3-05b lands first creates that file.

Files: `CR/go/localmatrix/upgrades/018-message-search.sql`, `CR/go/readmodel/search.go`, `CR/scripts/build-mobile.sh`.

Steps:

1. Add FTS5 over `local_event.text` with the C105 tokenization, maintained in the same writes as `local_event`, and backfill existing rows in batches.
2. Build with the `sqlite_fts5` tag for `mattn/go-sqlite3`, in `go test` and in `gomobile bind` (`build-mobile.sh`).
3. Add `searchMessages({ query, chatKey?, cursor })` to the generated bridge, and the search screen (`packages/client/messenger/src/features/search/**`) on it.

Acceptance: Go tests find English, Malay and Chinese text with 1, 2 and 3+ character queries, within one chat and across chats.

Commit: `Search device messages`

### M2a App shell, local DB and API client

Files: `packages/client/messenger/app/**` (expo-router), `packages/client/messenger/src/{api,db,auth}/**`, `packages/client/messenger/{package.json,app.config.ts,metro.config.js}`, `.env.example`.

Steps:

1. **Dependencies:** add `expo-router`, `@tanstack/react-query` and `@shopify/flash-list` at the exact versions matching Expo SDK 57 (`bunx expo install`).
   - Routes: `chats/`, `chats/[chatKey]`, `connections/`, `groups/[id]` and `settings/`.
   - `App.tsx` state navigation is removed as screens move.
2. **Local DB:** one versioned expo-sqlite module `src/db/` owns `telephone.computer.db`, using `PRAGMA user_version` with an ordered migration list. Migration 1 moves the existing tables out of the old `telephone-local.db` file (`ATTACH`, copy, then delete that file).
   - The adopted tables are (`local_chat_filters`, `local_chat_filter_members`, `pending_chat_selection`, `pending_group_creation`) and `composer_drafts` (P0-13 #11).
   - The four modules that open the DB today use `src/db/` instead: `draft-persistence`, `groups`, `pending-chat-selection` and `pending-group-creation`.
3. **API client:** `src/api/` is one typed client over `fetch`.
   - Migrate `packages/client/messenger/src/data/control.ts` to `parseResponse` and delete `tooling/response-assert-baseline.json`.
   - It sends the session cookie and `APP_VERSION_HEADER`, and reads every response with `parseResponse`.
   - It maps 401 to sign-in and 426 to an update screen.
   - TanStack Query hooks live per feature in `features/<x>/api.ts`.
4. **Auth screens:** sign-up, verify and sign-in screens on `/api/auth` (P1-03).
5. **Sentry (C111).** Follow Sentry's manual Expo guide (https://docs.sentry.io/platforms/react-native/manual-setup/expo/), with the privacy settings below in place of its sample values. The steps were checked on 2026-10-11 against `@sentry/react-native` 8.30.0.
   - **Install (guide step 1):** run `bunx expo install @sentry/react-native` for the version Expo SDK 57 pins.
   - **Config plugin (guide step 2):** wrap the exported config in `app.config.ts` with `withSentry` from `@sentry/react-native/expo`.
   - **Source map upload:** keep it off (`SENTRY_DISABLE_AUTO_UPLOAD=true`) until the owner supplies the org and project slugs and a `SENTRY_AUTH_TOKEN`. That is an owner step at release time; the token goes only in an ignored env file, never in Git.
   - **Metro (guide step 3):** add `metro.config.js` using `getSentryExpoConfig(__dirname)`.
   - **Init and wrap (guide steps 4 and 5):** call `Sentry.init` at the top of `app/_layout.tsx` and export `Sentry.wrap(RootLayout)`. The DSN comes from `EXPO_PUBLIC_SENTRY_DSN_MESSENGER`; with no DSN, there is no init.
   - **Privacy settings.** Do not copy the guide's sample options; the screen and its text are message content.
     - No `mobileReplayIntegration`, and both replay sample rates are 0.
     - No profiling and no `tracesSampleRate`. Set `enableLogs: false`.
     - Set `attachScreenshot: false` and `attachViewHierarchy: false`.
     - Turn off every data-collection option the installed version offers: `dataCollection` when supported, otherwise `sendDefaultPii: false`.
   - **Scrubbing:** apply the same `beforeSend`/`beforeBreadcrumb` rules as P1-13. Drop every breadcrumb, because touch and console breadcrumbs carry on-screen text. Keep only exception type, stack, release, environment, OS and app version.
   - **`.env.example`:** keep `EXPO_PUBLIC_SENTRY_DSN_MESSENGER` in the messenger section. P1-13's completeness test enforces it.
   - **Verify (guide step 7):** unit tests with an injected transport cover scrubbing. Then send one synthetic error from a Release simulator build; this is simulator evidence. The temporary trigger is not committed.

Acceptance:

- `bun test tests/client/messenger` covers DB migrations from an empty DB and from a DB with the legacy tables, and the API client's 401, 426 and `unsupported` paths.
- An iOS Simulator build signs in against a local API.

Commit: `Rebuild the app shell, local database and API client`

### M2b Chats and timeline

Files: `packages/client/messenger/src/features/{chats,conversation}/**`.

Steps:

1. **Screens:**
   - The chat list uses `listChats` with FlashList.
   - The timeline uses `readTimeline` with an inverted FlashList.
   - Both read through the M1 calls. The search screen arrives with M1b.
2. **Refresh:** M1 change events invalidate the matching TanStack Query keys `(connection, generation, chatKey)`. There are no timers and no "refresh" buttons.
3. **Remove sampling (AP-22):** delete the sampling code (`ACCOUNTS_PER_WINDOW`, `EVENTS_PER_ACCOUNT`, `refreshSample`, `loadOlderSamples`, `data/recent-chats.ts`) and the "Account window", "Account page depth" and "Refresh sample" UI.

Acceptance:

- **component tests with the fake native module:** pagination and change-event invalidation.
- **Simulator check:** 100,000 local events scroll without dropped pages (FlashList blank-area metric recorded).
- `grep -rn "Refresh sample\|account window\|page depth" packages/client/messenger/src` is empty.

Commit: `Show chats and timelines from the native read model`

### M2c Composer, sending and drafts

Files: `packages/client/messenger/src/features/composer/**`, `packages/client/messenger/src/data/drafts.ts`.

Steps:

1. **Drafts:**
   - One draft per (owner, chat) across group views (C56), persisted through `src/db/`.
   - Explicit send through the native send call, with a stable command id and send states (messenger.md U05).
2. **Replies:** actual replies to a message come from explicit connector reply links (C47) and are shown before any suggestions (C24). This card lays out the slot, sized for `SUGGESTION_OPTIONS` (from `@common/contracts/limits`) single-line previews, and reserves it for every target in the P2-06 replyable listing; M2e fills it.
3. **Bridge:** move the send and reply methods to the generated bridge and delete their hand-written versions.

Acceptance:

- **tests:** a draft survives an app restart, a send command id is never reused, and replies render before the suggestion slot.

Commit: `Rebuild the composer with persistent drafts`

### M2d Connections, groups and selection

Files: `packages/client/messenger/src/features/{connections,groups}/**`.

Steps:

1. **Connections:** screens for the WhatsApp pairing-code login (messenger.md U17) and the Meta login, through the generated bridge.
2. **Groups** (P1-04 API):
   - groups, members and roles
   - Select All, which includes future chats (C44); deselecting switches to an explicit list (C55)
   - All Chats is local and undeletable (C46)
   - free groups are local filters (C29)
3. Split `ChatSelection.tsx` under the size rules.
4. Delete `MessengerHome.tsx` once its last function has moved, and remove every moved file from `tooling/legacy-files.json`.

Acceptance:

- **tests:** each selection rule, and pending group creation survives a restart.
- `MessengerHome.tsx` no longer exists.

Commit: `Rebuild connections, groups and chat selection`

### M2e Suggestions, refinement and memory browsing

Files: `packages/client/messenger/src/features/{suggestions,memories}/**`.

Steps:

1. **Suggestions:** the suggestion slot reads `GET /v2/groups/{g}/suggestions/{target}` (P3-06) and shows each option as a single-line preview (C104).
   - `pending` asks the sync service (M3) through the bridge to serve the job's stream, then refetches when the sync service reports the job done. The UI holds no streaming logic.
   - Tapping an option fills the composer with its full text, and sending stays explicit (C104). Fewer options than `SUGGESTION_OPTIONS` keep the slot's size.
2. **Refine:** the magic wand starts P3-07 and fills the composer only if the draft revision still matches.
3. **Memory browser:** shows owner and group memories and owner memory search (P3-05). Superseded memories are struck through and link to their replacement; invalidated ones show their reasons (C31).

Acceptance:

- **tests:** each suggestion state, a stale refinement discarded, and paging through the memory browser with `access_changed`.

Commit: `Show suggestions, refinement and memory history`

### M3 Go sync service

Files: `CR/go/sync/*.go`, `CR/go/localmatrix/upgrades/019-sync-queue.sql`, `packages/common/contracts/native/sync.ts`.

Steps:

1. **Durable queue:** upgrade 019 adds `sync_queue(id, kind, chat_key, idempotency_key UNIQUE, state, attempts, next_attempt_at, payload)`. The payload holds descriptors only, never message text.
2. **Session:** the session token lives in the platform keychain with `AfterFirstUnlockThisDeviceOnly` (SecureStore today). Background entry points (BGAppRefresh, the FCM-started service, WorkManager) run without React Native, so the native layer reads the token and passes it to Go. Go keeps it in memory only.
3. **Upload lock:** acquire, renew and release per chat through P1-08, with one holder per chat across the user's devices (C53).
4. **Window planner:**
   - Live windows flush after `LIVE_WINDOW_QUIET_MS` of quiet or `LIVE_WINDOW_MAX_MESSAGES`.
   - History is planned by day and timezone, at most 100 messages and 1 MiB per frame, with a token estimate and bounded overlap (ingest.md I07; history-import.md).
   - Every window gets a digest. Its domain is `telephone.computer.upload-window.v2` (C113), replacing `telephone.local-upload-window.v1` when the planner replaces those reads.
   - The planner reuses `localmatrix/upload_window.go` reads.
5. **Job streaming:**
   - Enqueue the job, open `/v2/jobs/{id}/stream` (P2-03), honouring `worker_starting` retries.
   - Stream the window, including attachments (P2-11), and answer `context_call` frames from the local DB within the budgets.
   - Record `done`.
6. **Source changes:** edits and deletes seen by the connectors (`local_message_removal`, new revisions) enqueue P2-07 changes. An edit job's stream must carry the message's original events plus the edit event, and every delete is also reported through the source-changes route. A history window whose message was deleted after planning answers `window_unavailable` (P2-08), so its other messages still process.
7. **History coverage:** report `discovered` and `fetched` counts to P2-08.
8. **Status:** the UI reads sync status through one generated bridge call and one change event. The UI holds no upload logic.
9. **Replace the Meta login re-read:** M2d's Meta login screen re-reads `readMetaLoginStep` every 500 ms because the native side sends no step event (AP-13); emit a step change event from Go and move the login methods to the generated bridge.
10. **Delete the legacy upload path:** `packages/client/messenger/src/data/ingest.ts`, `src/data/context.ts`, the `paid_chat_*` Go files, and the paid-upload bridge methods.

Acceptance:

- **Go unit tests** with an `httptest` fake API: the planner (day and timezone splits, overlap, digests), queue retry and de-duplication, and lock renew and loss.
- **Go integration test** (`-tags integration`) against a local `packages/server/api` with local machines and a fake LLM:
  - a 5,000-message chat syncs exactly once across a kill and restart of the sync service
  - a second device's sync waits for the lock

Commit: `Move uploads into the Go sync service`

### M3b Multi-device upload de-duplication

M3 found that two devices of one user plan different windows for the same messages: sequences and observed times are device-local, so window digests differ, and a device that takes over a chat's upload lock re-extracts messages the previous holder already committed (duplicate memories and cost).

Files: `packages/server/api/src/routes/{windows,history}.ts`, `packages/server/common/tenant-db/queries/sources.ts`, `packages/common/contracts/http/{windows,history}.ts`, `CR/go/sync/*.go`.

Steps:

1. A content-free server answer tells the lock holder which of its candidate source message ids (with revision) are already committed for the chat, bounded per request, for example a `POST /v2/chats/{chatKey}/source-status` with ids only, read from the owner's tenant `source_messages`.
2. The sync service drops committed messages from planning (keeping the window boundaries content-free) and plans only the rest; history coverage counts them as processed.
3. The server keeps refusing duplicate extraction defensively: a window whose messages are all committed completes without a model call.

Acceptance: a Go integration test where device A uploads 5,000 messages, then device B takes the lock with the same history and makes no extraction call for A's messages; db/route tests for the status answer; the step 7 gate.

Commit: `Skip messages another device already uploaded`

### M4 Notifications

Files: `packages/server/notification-relay/**`, `packages/client/messenger/ios/NotificationService/**`, `CR/go/notify/*.go`, Android service files from the M0 result.

Until the Apple Developer Program exists (C112), build and test the APNs sender against a fake APNs server, and record Android physical-device evidence only. The iOS evidence step stays open and is recorded as a blocker.

**Split (orchestrator, 2026-10-14; revised for C119):** **M4b** is now the Android half of steps 3–4 on an Android emulator with real FCM: the device registers its FCM token with the relay, and an FCM data message starts the M0 foreground service, which opens the connector and posts the notification. Locally the relay runs on this Mac. A fake source push stands in for WhatsApp's in the tests. For the real-push run, a Cloudflare quick tunnel gives the local relay a public HTTPS origin (C121); the run stops for the owner to link a WhatsApp test account on the emulator, then records WhatsApp → tunnel → relay → FCM → notification timings. M4b also revokes a device's relay registrations when the API revokes the device. **M4c** is step 2 (iOS) and the iOS evidence, after M0b. The earlier note follows. M0 is punted (C117) and M0b waits for the Apple Developer Program (C112), but the relay service depends on neither. **M4a** is step 1 (the relay app with fake APNs and FCM servers, its unit tests and an e2e from a fake source push to a fake device token) and may land now. **M4b** is steps 2–4 and the physical-device evidence; it waits for M0/M0b. M4 is `done` only when both are. M4a landed at `cc28c91`; M4b also revokes a device's relay registrations when the API revokes the device, and needs the relay's public HTTPS endpoint and remote registration store (owner input, C73).

Steps:

1. **Relay app** `packages/server/notification-relay` (Hono): device push registrations; an inbound endpoint per registration for source push (web push, as used by whatsmeow push registration); and senders for APNs (token auth) and FCM HTTP v1.
   - It holds push-only credentials (C21).
   - It never persists or logs payloads, and de-duplicates per destination ([notifications.md](../requirements/notifications.md)).
2. **iOS:**
   - Build the Notification Service Extension from the M0 result. It decrypts locally from the App Group database, never boots React Native and never calls an LLM.
   - Default content is sender and preview, subject to OS privacy settings (C61).
   - BGAppRefresh catch-up runs the sync service.
3. **Android:** an FCM data message starts the M0 foreground service, and WorkManager runs uploads.
4. **Devices:** every device links to the source directly and receives notifications (C54).

Acceptance:

- **unit:** relay registration, de-duplication and payload non-persistence (no write calls).
- **Physical-device evidence** for WhatsApp on both OSes in the foreground, background, terminated and locked states, recorded in the ledger with dates and build numbers.

Commit: `Deliver background notifications through the relay`

### M5 Android bring-up and mobile e2e

**Split (orchestrator, 2026-10-14):** this Mac has no Android emulator or system image, and the owner chose the iOS Simulator first (C117). **M5a** does steps 1, 2 and 4, writes the step 3 flows and runs them on the iOS 26 Simulator. **M5b** runs the same flows on an Android emulator once the owner brings Android back (with M0). M5 is `done` when both are.

Files: `CR/scripts/build-mobile.sh`, `packages/client/messenger/app.config.ts` (config plugins), `CR/go/fakeconnector/*.go`, `packages/client/messenger/.maestro/*.yaml`, `.github/workflows/mobile.yml`.

Steps:

1. **Android build:**
   - Add `android/amd64` next to `android/arm64` in `gomobile bind`, and rebuild the AAR (stale since 2026-09-28).
   - Android settings come from config plugins, because `packages/client/messenger/android/` is generated and ignored.
2. **Fake connector:** a network behind the `fakeconnector` build tag serves deterministic chats for e2e builds only.
3. **Maestro flows:** pairing with the fake connector, chat list, timeline, search, send, a group with Select All, and showing the options and using one. They run on the iOS Simulator and an Android emulator.
4. **CI workflow:** macOS for iOS and Ubuntu for the Android emulator. The file is ready for when publication is authorized; nothing is pushed.

Acceptance: the Maestro flows pass locally on both platforms, and the run output is recorded in the ledger.

Commit: `Add Android builds and mobile e2e flows`

### M2f App defects the e2e flows found

Added by the orchestrator, 2026-10-14, from M5a's Maestro runs on the iOS Simulator. The flows work around both defects today.

Files: `packages/client/messenger/src/**`, `CR/go/sync/**` (only if the sync service needs a new wake-up), `packages/client/messenger/.maestro/*.yaml`.

Steps:

1. **Sync after registration:**
   - Today, after Select All registers the phone (`device_registration_required` until then), sync stays halted with "waiting for this phone to register" until the app restarts.
   - Fix: sync resumes as soon as registration commits, through an event or hint and not by polling (AP-13).
2. **Keyboard on iOS:**
   - Today the keyboard covers the composer and cannot be dismissed, so Send cannot be reached while typing.
   - Fix: the composer stays above the keyboard on iOS and Android, and the keyboard can be dismissed by dragging the timeline or tapping outside it.
3. **Flows:**
   - Remove the workarounds: the paid-group flow's app restart, and the send flow reopening the chat.
   - Rebuild the end-to-end app from current main and run all seven flows on the iOS 26 Simulator.

Acceptance: unit or e2e tests for both fixes through public interfaces; all seven Maestro flows pass without the workarounds on a build of the committed tree, with the run output in the ledger; the step 7 gate.

Commit: `Resume sync after registration and keep the composer above the keyboard`

### M3c Wake parked chats when a paid group's chats change

Added by the orchestrator, 2026-10-14, from M2f. When a lock answers `not_entitled` (no paid group funds the chat), the sync service parks the chat for `notEntitledRecheck` (15 minutes): it sets `setEligibleAfter` and `postponeChat` in `CR/go/sync/items.go`. When this phone then assigns that chat to a paid group, or Select All covers it, the chat still waits out the 15 minutes.

Files: `CR/go/sync/**`, `CR/go/mobile/sync.go`, `packages/common/contracts/native/sync.ts`, `packages/client/messenger/src/features/{groups,sync}/**`.

Steps:

1. When a selection or assignment change on this phone settles, the app tells the sync service through M2f's hint path (generated bridge, no polling). The service clears the parking on chats it parked as `not_entitled`, so they are tried again at once. The server stays the authority: a chat that is still not funded parks again.
2. A change made on another device or by another member still waits for the recheck interval; record that in the card's ledger line.

Acceptance: a Go test where a parked chat syncs right after the hint, and a chat that is still unfunded parks again; TS tests that the hint fires after a settled change; the paid-group Maestro flow (iOS Simulator) assigns a previously parked chat and sees it sync without waiting; the step 7 gate.

Commit: `Wake parked chats when a paid group changes`

### M7 Change feed on the device (C120)

Added by the orchestrator, 2026-10-14 (C120).

Files: `packages/client/messenger/src/**`, `CR/go/sync/**`, `packages/common/contracts/native/sync.ts`.

Steps:

1. **Read the feed:** the app reads `GET /v2/changes` from its stored cursor at start, on return to the foreground (`AppState`), and when told to by a push (M4d). It keeps the cursor in the local DB and reads every page until it is caught up. On `reset` it refreshes everything once.
2. **Apply each kind:**
   - Chats or entitlement changed: send the M3c hint, which wakes parked chats, and invalidate the affected TanStack queries.
   - Members changed: invalidate group queries.
   - This device revoked: sign out locally.
3. **Foreground refetch:** TanStack Query's `focusManager` follows `AppState`, so stale server data refetches on return to the foreground.
4. **Safety net:** the sync service's `notEntitledRecheck` becomes one hour, with its rationale updated (C120).

Acceptance:
- Unit tests for the reader (paging, cursor persistence, `reset`) and each applier.
- An e2e against the real API: another device assigns a chat, the feed read on foreground wakes the parked chat, and it syncs without waiting for the recheck.
- The paid-group Maestro flow on the Android emulator.
- The step 7 gate.

Commit: `Read the change feed at start and on foreground`

### M4d Push doorbell for the change feed (C120)

Added by the orchestrator, 2026-10-14 (C120).

Files: `packages/server/api/src/**`, `packages/server/notification-relay/**`, `packages/client/messenger/**` (Android first).

Steps:

1. When feed entries are written for a user, the API asks the relay, as a content-free control job, to send a payload-free wake-up to that user's registered devices. Bursts coalesce per user.
2. On Android, the FCM data message makes the app read the feed (M7) without opening the UI. iOS follows with M4c.
3. Pushes are best effort: a dropped push only delays a change until the next start or foreground.

Acceptance:
- An e2e from an assignment change to a fake FCM request carrying no payload.
- An Android emulator run with real FCM: a change made through the API wakes a parked chat on the backgrounded app within seconds, with the time recorded in the ledger.
- The step 7 gate.

Commit: `Ring devices when their change feed moves`

### M2g App defects the Android flows found

Added by the orchestrator, 2026-10-14, from M5b's runs on the Android emulator.

Files: `packages/client/messenger/src/**`, `packages/client/messenger/.maestro/*.yaml`.

Steps:

1. **Sender names:**
   - Today the timeline labels senders by their raw source id (`MessageRow` renders `senderId`, for example `lid-201000000001`), even when the source provides a name.
   - Fix: show the name from the read model, falling back to the phone number and only then to a short id.
   - The flows assert a name.
2. **Pairing errors:**
   - Today `whatsapp-login.ts` shows "Enter a valid international phone number" for any `submitPhone` error, which hid the cause of one failed run (an empty phone field on a fresh install).
   - Fix: map each failure kind to its own message; report unknown errors to Sentry without content.
   - Find why the field was empty, if it reproduces.
3. **Android keyboard:**
   - The emulator's touch input counts as a stylus, so Gboard shows only a floating toolbar.
   - On the test AVD only, turn off stylus handwriting so the full keyboard appears.
   - The send flow then shows the composer staying above the docked keyboard on Android 16 edge-to-edge, and fixes it if not.

Acceptance: unit tests for steps 1 and 2; all seven flows pass on the Android emulator with the new assertions; the step 7 gate.

Commit: `Show sender names, explain pairing errors and check the Android keyboard`

### M2h Direct chat titles on real WhatsApp

Added by the orchestrator, 2026-10-14, from M2g. The connector's bridge config leaves `PrivateChatPortalMeta` off, so a direct chat's portal name does not follow the other person's ghost name, and the chat list may show a conversation id for real WhatsApp direct chats. The fake source names its chats, so the flows never showed it.

Files: `CR/go/mobile/**` (bridge config), `CR/go/readmodel/**`, `CR/go/localmatrix/**`.

Steps:

1. A direct chat's title is the other person's name under C122. With no saved name, it is their phone number with `~push name`, and failing that a short id. M2g's sender labels follow the same rule. Group titles are unchanged. (Amended 2026-10-15 for C122: the saved contact name, push name, business name and phone are kept apart through the read model and the bridge, so the app can show `+60 12-345 6789 ~Aisha`.)
2. Choose between turning on `PrivateChatPortalMeta` and deriving the title in the read model. Check what bridgev2 does at the pinned version for an unnamed ghost and for a name change.
3. A name change on the source updates the title without a restart.

Acceptance:
- Go tests with portals and ghosts shaped like real WhatsApp ones: an unnamed direct portal, a named ghost, a ghost renamed later, a number-only ghost, and a group.
- The timeline and chat-list flows still pass.
- The step 7 gate.

Commit: `Title direct chats by the other person's name`

### M2i Timeline polish the Android runs found

Added by the orchestrator, 2026-10-15, from M2g and M2h.

Files: `packages/client/messenger/src/features/conversation/**`, `CR/go/readmodel/**`.

Steps:

1. **Keyboard:** with the keyboard open, a chat keeps showing its newest messages above the composer. Today the list keeps its top offset and the newest messages sit under the composer. Check that the timeline is an inverted FlashList as target §10 says, and fix the anchoring.
2. **Renames:** timeline sender labels refresh when a person's name changes, as direct chat titles already do (M2h).
3. **Avatars:** a direct chat's avatar comes from the other person, as its title does.

Acceptance: unit tests for each; the send and timeline flows assert the newest message is visible with the keyboard open; all seven flows pass on the Android emulator; the step 7 gate.

Commit: `Keep the newest messages in view and follow renames in the timeline`

### M3d Direct media on the device: avatars and message media on real WhatsApp

Added by the orchestrator, 2026-10-15, from M2i. The connector runtime never calls `SetUseDirectMedia()`, so bridgev2 reuploads avatars and message media through `intent.UploadMedia`. The local adapter refuses that ("local media upload requires a verified protected file"). On real WhatsApp, as a result:
- contact and group avatars are never stored (`AvatarSet` stays false, and later changes are skipped);
- message media most likely fail to convert.

The fake source never takes this path. M3's ledger already noted that attachments wait for direct media download to be proven on a device.

Files: `CR/go/mobile/**`, `CR/go/localmatrix/**`, `CR/go/readmodel/**`, `packages/common/contracts/native/**`, `packages/client/messenger/src/**`.

Steps:

1. **Direct media:** turn it on for the WhatsApp connector, and for Meta where it supports it, when the runtime opens. Avatars and message media then become locally minted content handles (`local_media`), with no bytes fetched during sync.
2. **On-demand reads:**
   - A generated bridge call reads one avatar or attachment by handle. It downloads through `DirectMediableNetwork.Download` into the protected attachment cache (M6a: emptied at open, same protection class) and returns a file URI.
   - Bound the size and the concurrency in `limits.ts`.
   - `syncMedia` keeps working on the minted handles.
3. **App:** the chat list and direct chat headers show avatars; the timeline shows images and media placeholders through the read call. Load lazily, never during scrolling, and refresh on a change hint.
4. **Fake source:** it serves avatars and one image message through the same direct-media path, so the flows exercise it. The real WhatsApp check happens in the owner-linked run (C121).

Acceptance:
- Go tests that drive mautrix-whatsapp's own conversion with whatsmeow-shaped events: an image message, a voice note, a contact avatar and a group avatar each become a handle and read back through the bridge call. An avatar change updates.
- The flows assert an avatar and an image are visible on the Android emulator.
- The step 7 gate.

Commit: `Serve avatars and media from the source on demand`

### M3f Meta and Instagram avatars on the device

Added by the orchestrator, 2026-10-16, from M3d. mautrix-meta v0.2609.0 implements `DirectMediableNetwork` for message attachments, but its `wrapAvatar` returns only `{ID, Get}`, with no direct-media handle, so bridgev2 still reuploads avatars through `intent.UploadMedia`, which the local adapter refuses. Messenger and Instagram chats show initials, and each avatar refresh downloads the picture and discards it. No Go test drives Meta or Instagram message media.

Files: `CR/go/mobile/**`, `CR/go/localmatrix/**`, `CR/go/readmodel/**`.

Steps:

1. Give Meta and Instagram avatars a locally minted handle, as WhatsApp's `makeDirectMediaAvatar` does, read on demand through the M3d bridge call. Do not fork the connector if the local adapter can mint the handle from the avatar's `Get`. Stop the download-and-discard.
2. Go tests drive mautrix-meta's own conversion with Messenger- and Instagram-shaped events: an image message, a voice note, a contact avatar and a group avatar each become a handle and read back through the bridge call.

Acceptance: those Go tests; the step 7 gate.

Commit: `Serve Meta and Instagram avatars from the source on demand`

### P3-15 Account deletion

Added by the orchestrator, 2026-10-16, from the requirements gap list (M09, C06, messenger.md Settings). Erasure is immediate after confirmation (orchestrator default, raised with the owner).

Files: `packages/server/api/src/**`, `packages/server/common/{control-db,tenant-db}/**`, `packages/common/contracts/http/**`, `packages/client/messenger/src/features/account/**` (API call and confirm only; the screen waits for the final UI).

Steps:

1. `DELETE /v2/me`, authenticated with a fresh password confirmation, marks the user deleted. In one batch it revokes every device and session (the P3-14 path, so M4b's sweep removes relay registrations), tombstones every group the user owns (P3-14 disposal), removes their memberships and assignments, and writes the feed entries.
2. A content-free control job erases the user's tenant database (memories, vectors, suggestions, metadata), cache rows they contributed, usage rows that name them, and provider artifacts the API holds for them. It is idempotent and resumes after `kill -9`. The control row keeps only the tombstone needed to stop re-use, with no email.
3. App: Settings "Delete account", with a confirm that names what is erased. On success it signs out and clears local data, including the connector runtime's sessions.

Acceptance: db and e2e tests. A user with 2 devices, 2 owned groups (one with other members), a membership in another user's group and 200 memories is deleted. Afterwards sign-in fails, the tenant DB is gone, the owned groups are disposed, the other members' groups and memories are untouched, and a second run is a no-op. The step 7 gate.

Commit: `Delete an account and erase its data`

### M8 Send photos, files and locations

Added by the orchestrator, 2026-10-16, from the requirements gap list (U04).

Files: `CR/go/mobile/**`, `CR/go/localmatrix/**`, `CR/go/readmodel/**`, `packages/common/contracts/native/**`, `packages/client/messenger/src/{native,features/composer}/**`.

Steps:

1. A generated bridge call sends one attachment (image, file, audio, video) or a location to a chat, gated per network by the connector's room features. The file is read from a local URI. Its size is bounded in `limits.ts`, and its local command id reconciles the echo as text sends do (U05 states).
2. Receive: audio, video and file messages become M3d handles readable through `readMedia`, and the read model carries their name, size and duration.
3. App: the composer's attach action picks a photo, a file or the current location (exact-version Expo pickers and location). The UI is minimal; the final UI restyles it.

Acceptance: Go tests through the fake WhatsApp server: an image, a file and a location are sent and echo with the right command id, and a network without the capability refuses before sending. TS tests for the composer states. The step 7 gate.

Commit: `Send photos, files and locations`

### M9 Instagram and Messenger notifications

Added by the orchestrator, 2026-10-16, from the requirements gap list. notifications.md requires background notifications for each core network; M4b covers WhatsApp only.

Files: `CR/go/{mobile,notify}/**`, the Android push files, `packages/server/notification-relay/**` (only if the payload shape needs it).

Steps:

1. Find how mautrix-meta at the pinned version receives Messenger and Instagram pushes (a web push registration, or only its live connection). Register the source's push with the relay as M4b does for WhatsApp.
2. A Meta push starts the M0 service, which posts the notification through the same path.
3. If Meta offers no push a companion can register, record that as a finding for the owner, with options: foreground-only Meta delivery does not satisfy the MVP.

Acceptance: Go tests with a fake Meta push; the step 7 gate. Real-account evidence comes at the milestone.

Commit: `Deliver Instagram and Messenger notifications through the relay`

### M10 Unlink accounts, clear cached media, report import coverage

Added by the orchestrator, 2026-10-16, from the requirements gap list (U09, U15, history-import coverage).

Files: `CR/go/{mobile,sync}/**`, `packages/common/contracts/native/**`, `packages/client/messenger/src/features/{connections,sync,account}/**` (logic and hooks; screens wait for the final UI).

Steps:

1. Unlink a source account: log out at the source, delete the local session and keys, stop its sync and release its upload locks. The same native wipe runs for every account when the user deletes their account (P3-15 leaves the connector runtime's sessions, keys and the local DB on the phone until this lands).
2. Clear cached media: empty the M3d read cache and report the bytes freed. Unsent media and upload obligations are kept (U15). Remove kept Messenger and Instagram avatar files that no ghost or portal uses any more (M3f keeps one file per avatar change), at open and on clear.
3. Import coverage: the sync service reports discovered, fetched, processed, failed and unavailable counts per network through the bridge, and the app exposes them through a hook.

Acceptance: Go and TS unit tests through public interfaces; the step 7 gate.

Commit: `Unlink accounts, clear cached media and report import coverage`

### P3-16 Sign in with Apple and Google only (C126)

Added by the orchestrator, 2026-10-16, from owner decision C126.

Files: `packages/server/api/src/**` (auth), `packages/server/common/control-db/**`, `packages/common/contracts/http/**`, `packages/client/messenger/src/features/account/**`, `packages/client/messenger/app.config.ts`, `tests/**`.

Steps:

1. **Server.**
   - Better Auth's Apple and Google providers verify a native ID token (Apple through `expo-apple-authentication`, Google through native Google sign-in), checking the issuer, audience, expiry, nonce and the provider's JWKS.
   - A verified email links to an existing user once. A new subject creates a user.
   - Remove the email and password sign-up, sign-in, reset and verification routes and their mail jobs. The JWKS fetcher and the clock are injected, so tests use a fake key set without any test-only production code (AP-09).
2. **Account deletion (P3-15)** confirms with a fresh provider ID token of the same subject, issued within 5 minutes, instead of a password. The DB-backed attempt throttle stays.
3. **App:**
   - The welcome screen offers Sign in with Apple (iOS only) and Sign in with Google.
   - The session flow stays cookie-based, as today.
   - Exact-version dependencies; the config plugins carry no secrets.
4. **Config:** provider client ids in the ArkType `Env` and `.env.example`, with no values. The real Apple Services ID/key and Google OAuth clients are owner inputs (Blockers).

Acceptance:
- db and e2e tests with a fake JWKS: Apple and Google sign-in create and reuse a user; a wrong audience, an expired token, a bad nonce and a replayed nonce are refused; the password routes answer 404; account deletion needs a fresh token of the same subject.
- The mobile e2e stack seeds its user through the fake provider.
- The step 7 gate.

Commit: `Sign in with Apple and Google only`

### M3e Data race in the sync stream session

Added by the orchestrator, 2026-10-15, from M4b. `go test -race` reports a data race in `CR/go/sync/session.go` (`streamSession.send`) during `TestAHistoryRunLeavesOutUploadedMessagesAndCountsThemProcessed`. It is on main as it stands.

Steps:

1. Find and fix the race, without sleeps or loosened asserts.
2. Run `-race` over the `sync` package (and `localmatrix`, if touched) as part of this card's gate, with the integration tag where those tests use it.

Acceptance: `go test -race -count=20` on the affected tests passes; the step 7 gate.

Commit: `Fix the data race in the sync stream session`

### M6 Device data protection (C102)

**Split (orchestrator, 2026-10-14):** **M6a** covers everything except the App Group container (iOS keychain class, attachment-cache backup exclusion, Android `allowBackup=false` and `dataExtractionRules` through a config plugin, the passcode warning, the log-scrub test, and the Go file-protection test for the connector DB) and may land now. **M6b** applies the protection class to the App Group container and needs M4b's extension. M6a found that expo-sqlite keeps the app database (`telephone.computer.db`: drafts, local filters) in iOS `Documents/SQLite`, which device and iCloud backups include; excluding that directory from backup is added to M6a as a follow-up (orchestrator, 2026-10-14). M6 is `done` when both are and the physical-device check passes.

Already in place:

- **iOS:** the connector DB in Application Support uses `completeUntilFirstUserAuthentication`, mode 0600, and is excluded from backup.
- **Android:** the connector lives in `noBackupFilesDir` and refuses to open before the user unlocks.

Steps:

1. **iOS:**
   - Apply the same protection class to the App Group container from M0/M4, so the SQLite `-wal` and `-shm` files inherit it.
   - Keychain items use `AfterFirstUnlockThisDeviceOnly`.
   - Exclude the attachment cache from backup (C59).
2. **Android:** set `allowBackup="false"` (it is `true` today) and add `dataExtractionRules` that exclude cloud backup and device transfer, through a config plugin.
3. **Both:**
   - Warn when the device has no passcode (`LAContext` device-owner authentication; `KeyguardManager.isDeviceSecure`).
   - Keep message content out of logs and crash reports.

Acceptance:

- **tests:**
  - the config plugin output contains the backup rules
  - a Go test checks the file protection attributes it sets
  - a log-scrub test fails on message text
- **Physical-device check:** files are unreadable before first unlock after a reboot.

Commit: `Harden on-device data protection`
