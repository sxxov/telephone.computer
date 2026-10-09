# Tenancy, local groups, and paid groups

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: revised through C49. The original server-backed free-tier cardinality rules are superseded. See [decisions](decisions.md).

## Two group lifecycles

Free groups are unlimited on-device chat filters. They have a local ID and chat selection, use the same group-picker UI, hide unselected chats, and have no server AI, shared memories, or authoritative server group record. Do not upload free-group names, assignments, or conversations merely to create a filter. App identity/push registration is a separate concern from group AI backing.

**All Chats** is the built-in, undeletable device-local view of every owner chat. It has no paid tier, membership/invitation flow, server group record, upgrade path or AI cache. Creating a paid group always creates a separate group with a new identity; it never converts All Chats or a local free filter in place.

New paid-group creation collects a name and selected chats, verifies entitlement, then activates server membership/assignments idempotently. Payment/provisioning failure leaves existing local views untouched. The shared selection UI supports explicit chats or Select All, including current and future chats. AI requires a separate active paid group containing the target chat, even when that group has just one member.

An authorized new group has a durable `provisioning` state until the creation owner's tenant memory database is verified ready on the required schema. Its pilot grant is consumed once and remains bound to that group through retry or failure. Selection may be configured while provisioning; AI admission and shared derived reads require `active` status and a current entitlement. The provisioning operation is per tenant and reconciles an ambiguous external creation before another attempt; several groups for one owner reuse one tenant DB. A late completion cannot reactivate a revoked, paused or expired group. Provisioning failure does not start the separate 30-day entitlement-loss recovery clock. A new member's tenant readiness is tracked separately and does not pause an otherwise active group.

Paid groups own server membership, roles, billing, assignments, shared-memory access and group caches. Downgrade pauses AI/sharing and retains former-paid state for 30 days, then removes its group cache/membership/assignment state. Owner memory history is governed separately and survives group expiry. Restoring that retained paid subscription is recovery, not converting a free local filter to paid. Local filters remain usable.

## Ownership and authorization

| ID | Rule |
| --- | --- |
| T01 | One application user is one tenant. Allocate a Turso memory DB when server AI is activated; local-only group creation does not provision one. |
| T02 | Paid-group membership authorizes eligible owner-held memories from assigned chats, including historical memories. It never grants raw conversations or sending as another user. |
| T03 | Sharing is non-transitive. A–B and B–C membership do not give C access to A. |
| T04 | Source sessions/decryption keys stay on-device. Approved push-only credentials belong to the notification service, never groups or memories. |
| T05 | Derive tenant from authenticated identity; a supplied tenant ID, DB URL, or model-generated ID is not authority. |
| T06 | Recheck membership, assignments, and entitlements before retrieval and before returning cached/generated results. Removal revokes access and invalidates dependencies. |
| T07 | Group roles control group actions, not other members' connectors. Admin access permits managing the group's billing/card. |
| T08 | Local caches are scoped and cleared/revalidated on access changes, logout, or resume. Previously seen/copied data cannot be recalled. |
| T09 | A personal chat may be assigned to several paid groups and any number of local filters. Each group view shows only the owner's selected chats. |
| T10 | Durable memories are per chat. All contributing chats must be assigned for a shared read; retrieval/suggestions may combine eligible records across active-group members. |
| T11 | No group memory database. Memories/vectors stay in owner tenant DBs. Suggestion caches are group-owned, not stored as tenant-owned caches. |

## Proposed storage ownership

| Store / table | Responsibility |
| --- | --- |
| Client `local_groups`, `local_group_chats` | Device-only filter selections; All Chats is a built-in view, not a paid-group identity; no free-group server rows |
| Control `users`, auth tables, `devices` | Identity/session/device lifecycle; no automatic free server group |
| Control `groups`, `memberships`, `chat_selection_rules`, `chat_assignments` | Paid group lifecycle, one membership role per user/group, per-owner explicit/all selection, resolved owner chat identities and access epochs |
| Control `subscriptions`, `entitlements`, `usage_events` | Group billing references, verified access, idempotent usage accounting; no card numbers |
| Control `group_suggestions`, `suggestion_dependencies` | Group-owned draft cache and source/memory/access revisions; all current entitled group members can read; client IDs match UI locations |
| Control `tenants`, `tenant_operations` | Lazy DB provisioning, region/engine/schema, deletion/migration recovery |
| Control `ingest_workers`, `ingest_reservations` | Whole-machine tenant ownership, fence, cleanup/quarantine and device routing; no raw content |
| Ingest scratch `chat_upload_leases` | Per-owner canonical-chat upload holder, expiry and generation within the active worker reservation; no permanent device writer role |
| Owner tenant DB | Immutable memories/citations/invalidations, vectors, processing receipts and replyable references |

The group cache may include target owner/connection/chat IDs to identify the private source and avoid collisions, but its ownership, lifecycle, authorization, billing, and invalidation are group-scoped. No group cache is reusable across groups. Cross-database invalidation uses authoritative dependency checks before serving, plus asynchronous purge; do not claim a distributed transaction.

## Selection and cache trust

Select All is an explicit per-owner ongoing selection rule, not a one-time expansion of current checkboxes. Newly discovered chats receive assignments and eligible historical memory visibility; advance assignment epochs before admitting their cache entries. Show that future chats are included. Confirmed manual-deselect behavior switches to an explicit selected set and explains that future chats stop autojoining. Preserve the remaining selected chats, revoke the deselected assignment and its cache dependencies, and do not introduce a separate future-inclusion-with-exclusions mode.

All current authorized paid-group members may read group-derived memories and cached suggestions. Client-supplied source IDs are routing/display metadata, not proof of source-account access. Enforce membership, paid entitlement, assigned target chat and data revisions server-side. No source-access verification/owner-approval flow is required. Raw WSS tools and sending remain owner-only despite shared derived-cache access.

## Simple auth and roles

Use [the identity and billing proposal](identity-and-billing.md): Better Auth and one role per membership (`owner`, `admin`, `member`). Owner includes admin capabilities and uniquely controls ownership transfer/group deletion. Roles vary across groups. Avoid a custom permission editor or multiple overlapping roles for MVP unless requested.

## Bounded retrieval without a membership cap

No maximum group size is defined. Bound concurrent DB reads, page size, candidates, tokens, and elapsed time. Expose incomplete coverage and continuation explicitly. Never silently return a sampled group as an exhaustive search, and never expose tenant DB credentials to members.

## Acceptance

- Create many local groups offline; inspect network/server storage and verify no group/AI provisioning occurs.
- Repeated paid-creation requests with one operation ID create one new group after verified entitlement; existing local filters/All Chats are never converted or removed.
- One chat belongs to A and B; remove A's assignment and reject old A cursors/caches/in-flight output, while B stays authorized.
- A new paid member can browse eligible historical memories with provenance, but cannot retrieve raw peer messages.
- A–B/B–C sharing stays non-transitive; forged tenants/groups are rejected.
- Cache ownership and deletion follow the group; cross-tenant source invalidation cannot expose stale cached output.
- Downgrade pauses AI/sharing for 30 days before group-state disposal; owner memories remain separate. All Chats cannot delete/upgrade/invite; new paid creation offers Select All including future chats. No default AI cache exists.
