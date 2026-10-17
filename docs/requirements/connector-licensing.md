# Connector licensing and open-source release scope

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Authority: C63/C74/C75. The user selects the `mautrix` bridge family for the three core networks, stops the direct `whatsmeow` spike, keeps testing internal until release, and defers the exact source/notice delivery boundary to release review before distribution. [Research and provisional component map](../research/2026-09-27T22-28-44.connector-reuse-and-source-disclosure.md) supplies the evidence; license requirements and unresolved legal scope are not user feature decisions.

| ID | Requirement | Acceptance |
| --- | --- | --- |
| L01 | Inventory exact connector/native/relay dependencies and applicable exceptions before adoption | Immutable revisions, notices, transitive graph and copied/modified file list recorded in F01 |
| L02 | Do not rely on the Beeper/Element named embedding exceptions | No assumption that telephone.computer inherits permission; any separate grant documented before use |
| L03 | Identify disclosure at the actual work/file boundary before distribution | Track provisional linkage and copied/modified files during integration; review the exact combined-work source boundary before release distribution rather than assuming a connector folder is independent |
| L04 | Keep source publication scope separate from data and credentials | Buildable source uses placeholders; no user data, sessions or production secrets published |
| L05 | Keep connector tests internal until release; satisfy applicable terms when triggered | No external pilot/app distribution before release review; stop and review earlier if actual integration creates an applicable network-use or recipient obligation |
| L06 | Do not choose a blanket first-party license or publish on the user's behalf | Exact required source/notice delivery reviewed before first external distribution; no publication authorized by this plan |
| L07 | Preserve architecture while evaluating compatible reuse | No source-token hosting, new backend runtime, helper process or unsupported mobile IPC introduced solely to claim a license boundary without plan review |

Current direction: evaluate on-device reuse of `mautrix/whatsapp` and the separate Messenger/Instagram bridges in `mautrix/meta`. The direct `whatsmeow` binding spike is stopped, unexecuted. The three core networks and background notifications remain MVP requirements. The exact embedded mobile linkage, disclosure boundary and source/notice package are release gates under C75; first-party Bun services are intended to remain independent and must be assessed against the actual integration.

## Copied and modified files (L01, L03)

The list of files copied from a connector or its libraries into this repository, or changed from upstream, that L01 asks F01 to record. This section states facts only; it decides nothing. Add a row whenever a file is copied.

| File | Upstream path | Version | Licence |
| --- | --- | --- | --- |
| `packages/client/messenger/modules/connector-runtime/go/mobile/bridgev2_defaults.yaml` (the `bridge:` and `backfill:` sections, reindented) | `maunium.net/go/mautrix`, `bridgev2/matrix/mxmain/example-config.yaml` | v0.31.0 | MPL-2.0 |
