# Remaining decision review

Status: current walkthrough complete, updated 2026-09-28. Product choices are answered, delegated or explicitly deferred; technical proof and implementation approval remain separate. C65 supersedes the former publication pause with an ownership/lint/runtime-performance revision. The user requested a guided walkthrough of remaining decisions. Keep questions in small batches and update [decisions](../requirements/decisions.md) plus affected requirements after each answer. These are clarification topics, not newly approved features or restrictions.

## Review sequence

| Round | Choice | Why it needs a product answer | State |
| --- | --- | --- | --- |
| 1 | Q18: phones only or supported tablet layouts at launch | Changes navigation layouts and acceptance devices; both phone platforms are already confirmed | Answered: phones only, tablets later (C50) |
| 1 | Q40: one or multiple active devices per user in MVP | Determines connector session ownership, local history availability, source identity and notification routing | Answered: per-chat summarisation upload lock, independent source links and multiple notification devices (C52–C54) |
| 1 | Q23: automatic regeneration after a source edit | Prior-revision invalidation and correction while preserving history | Answered: automatic regeneration (C51) |
| 2 | Q18: Android minimum policy | Determine native compatibility and real-device support | Answered: delegated to native-stack testing (C58) |
| 2 | Q41: deselecting one chat after Select All | Future inclusion behavior | Answered: explicit selection; future chats stop joining (C55) |
| 2 | Q42: composer draft ownership across group views | Preserve text when switching groups while suggestions use active group | Answered: one draft per chat (C56) |
| 2 | Q43: correcting an inaccurate generated memory | Owner-triggered manual invalidations | Answered: no manual invalidation in MVP (C57) |
| 3 | Q44: local raw history, media and phone replacement | No durable raw server archive; network history may be unavailable | Retain text/on-demand media (C59); use direct source linking (C54). Research confirms no custom transfer is needed for that MVP baseline; actual history coverage needs proof |
| 3 | Q45: language presentation | Separate interface translation from multilingual message/AI behavior | Answered: English UI first, localize later (C60); message/AI languages unchanged |
| 3 | Q46: notification previews | Respect OS/user privacy settings; delivery needs device evidence | Answered: sender and message preview (C61) |
| 4 | Q47: initial customer, offer and paid usage policy | B2C/B2B prices are candidates; usage needs measured costs | Answered: explicit test-entitlement pilot; commercial terms/live collection deferred until measurements (C62) |
| 4 | Purchase/release route | Select the actual sales/distribution flow after checking current store rules; Stripe preference is confirmed but is not a storefront exemption | Deferred with C62; before live billing UI/distribution |
| 5 | Q48: connector reuse and open-source boundary | Named company exceptions and combined-app licensing affect distribution | Answered by C63/C74/C75: select the `mautrix` family, stop the direct `whatsmeow` spike, keep testing internal, and review exact source/notice delivery before release distribution or an earlier applicable trigger |
| 5 | Former macro publication dependency | Historical pause | Superseded by C65: dependency removed; plain TypeScript/lint/ownership policy replaces it |
| 6 | Runtime-specific skill, strictness and delivery mode | Match requested parameter enforcement and avoid assuming V8 is Bun's engine | Answered C66–C68: Bun retained, strict wrappers including callbacks, narrow lint/type implementation approved and verified in D15 |

Phone recovery was reviewed against [primary-source history documentation](../research/2026-09-27T22-08-09.source-native-history-recovery.md). WhatsApp source-native history transfer is distinct from building a telephone.computer transfer feature; do not promise complete historical recovery.

An answer may resolve several rows. Do not ask again where existing decisions already settle the behavior. Do not convert a queued choice into an implemented default.

## Engineering work already delegated

These need research or test evidence rather than asking the user to guess:

- Native connector reuse, licenses, background notification feasibility on each core network, and conditional TikTok support.
- Exact compatible Expo/React Native/native module versions and Android constraints. [Current Expo baseline check](../research/2026-09-27T21-55-35.android-minimum-decision.md) is not a product minimum or connector proof.
- Plain TypeScript/lint compatibility, explicit parameter intent and safe output reuse; measured runtime behavior and ArkType client/server compatibility.
- Better Auth/Kysely/Turso integration; tenant transaction/fencing behavior; group retrieval and common-cache correctness.
- Fixed Fly pool reset/replacement, provider callbacks, orphan recovery, whole-history chunk sizes, fairness and measured latency/cost.

The proposed architecture remains subject to the implementation plan review. The user already delegated a simple conventional auth choice and connector research; do not repackage those as arbitrary vendor-choice questions.

## Explicitly deferred

Provider policy/retention/residency stays placeholder under C30. Resolve it before real-message inference. Exact commercial prices and resource allowances can follow evaluation; this does not authorize live purchases, unlimited paid usage or a new hard pilot spend cap. Application implementation approval remains separate from requirement answers.

## Ready planning scope

[Sprint 1](003-sprint-1-foundation-and-feasibility.md) now supplies the file-level foundation/proof sequence, acceptance criteria and dependency gates. No additional broad product questionnaire is needed. The former compiler-release dependency is removed. Native/cloud access remains tied to its dependent implementation story; current tooling scope is in 004.
