# Product requirements

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: draft for review. Confirmed requirements retain stable IDs. Detailed behavior marked “proposed” remains subject to [decisions](decisions.md).

## Product

`telephone.computer` is a unified mobile messenger with Copilot-like inline reply suggestions. It combines the owner's conversations from different networks in one list, builds durable source-cited memories, and makes memories from assigned chats available within application groups.

An **application group** is either a device-local free chat filter or a paid subscription/membership context. A **network group chat** is a conversation supplied by a connector. They are not the same entity.

| ID | Requirement | Acceptance evidence |
| --- | --- | --- |
| P01 | React Native app on iOS 26+ and Android in the first release | The approved feature matrix passes on physical devices on both platforms |
| P02 | One user is one tenant; multiple application groups per user | Tenant identity remains stable across group switching |
| P03 | Unlimited free groups are device-only chat filters; no server group or AI backing. All Chats is undeletable/local; paid groups are always new | Offline filter creation sends no group/AI requests; new paid creation is idempotent and payment-gated |
| P04 | Paid groups own roles, billing and suggestion caches; admins manage the group card | Same user can have different roles in two groups; no tenant-owned authoritative suggestion cache |
| P05 | Connector sessions/keys stay on client; messages stream temporarily to ingest | Credential-flow audit and network/storage inspection |
| P06 | Durable server chat knowledge consists of memories and derived metadata, not raw chat history | All server stores/logs/queues inspected after terminal worker/volume reset |
| P07 | Fellow group members can browse relevant owner-held memories from assigned chats; active-group suggestions may use them | Authorized shared query succeeds; non-member query fails; assignment removal revokes access/caches; all eligible history and per-chat provenance enforced |
| P08 | Inline suggestions appear without moving visible messages after loading | Delayed/failed/out-of-order generation tested with row-position instrumentation |
| P09 | Unified chat list displays source-network identity and supports text/media sending | Each release connector passes capability tests; no ambiguous account routing |
| P10 | No calls; no bottom bar; Telegram-like group sidebar; Apple-led glass/native styling | UI review on compact/wide screens and both platforms |
| P11 | Notifications and resumed catch-up work within documented per-network/OS constraints | Real-device foreground/background/terminated/restart matrix |
| P12 | Planning documents, citations, ledger, root instructions, modular skills | Documentation audit and stable links |
| P13 | Malaysia-first English/Chinese/Malay release; WhatsApp, Instagram, Facebook Messenger core, TikTok conditional | Multilingual/code-switching evaluation and per-network capability evidence |
| P14 | Strong foundational MVP with documented expansion points; no defined maximum group size | Bounded request resources and explicit coverage; no invented membership cap |

## First demonstrable slice — proposal

Launch device scope is iPhone and Android phones; tablet layouts follow later. Devices link directly to the source network where supported and receive notifications independently. A per-chat upload lock admits only one device at a time for memory summarisation; this does not establish a permanent writer device or restrict message sending.

One selected network, two real users in a paid test group, two phones across iOS/Android, ephemeral ingest, one day of source-cited memories, and one visible set of reply suggestion options (C104) with an explicit send action. This is an implementation milestone, not a reduction of the final release scope.

## Interaction decisions

Confirmed interaction: several alternative suggestions (C104, default 3); tapping one inserts its text into the composer. The composer then has a magic-wand button for a prompt that revises the draft. Sending is a separate explicit action. Replyable messages remain replyable after responses and over time. Display actual replies before the generated suggestions. A model initially identifies messages where replying would be useful. Actual replies use explicit connector reply-to links only; do not infer response associations or impose an unanswered-only rule or age horizon.

Confirmed: raw conversations and sending remain private to the owner. All Chats is an undeletable local view of all owner chats and cannot upgrade. Paid groups are created separately with chat selection, including a Select All toggle covering future chats. They may assign each chat to multiple other groups; each group view shows only assigned personal chats. Members may browse relevant memories held in their owners' databases, and suggestions can combine authorized memories across members of the active group. Removal revokes future access and invalidates affected suggestion caches. Durable memories are per chat; every contributing chat must be assigned. All eligible history is visible. No group memory database is created. Free groups provide local filtering only; server AI requires an active paid group.

## Explicitly outside current release requirements

Calls are excluded. Desktop/web client, autonomous sending, shared raw inbox, CRM, hosted Matrix federation, and arbitrary workflow automation have not been requested. A reference artifact does not add them to scope.

## Definition of a reviewed requirement

Every requirement change has a user decision or accepted implementation rationale, affected stories, acceptance evidence, and updated ledger entry. Numerical budgets and both candidate commercial offers remain proposals. See [scaling and economics](scaling-and-economics.md).
