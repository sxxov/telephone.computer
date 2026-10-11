# Shared WSS message-context tools

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: toolset approved by C32; bounded contract details proposed. Both memory extraction and suggestion/refinement use the same definitions and implementation.

## Contract and ownership

Propose `packages/context` for the shared server tool executor, with runtime ArkType shapes in `packages/common/contracts/context.ts` and a messenger WSS responder backed by its local conversation store. Ingest owns temporary raw context. This is one domain toolset, not a general agent framework or a new always-on service.

Each request binds authenticated user/device, processing session/fence, paid group where applicable, connection/account, chat, tool-call ID, deadline, and bounded result budget. Tools cannot select arbitrary tenant DBs, URLs, filesystem paths, or another member's raw chats. Group memory retrieval is a separate authorized read tool returning owner-held memories only.

| Operation | Required query scope | Stable result |
| --- | --- | --- |
| Previous / next | Anchor message ID and revision, direction, count | Ordered bounded neighboring messages and continuation cursor |
| Specific offset | Anchor plus signed offset and bounded count | Snapshot/cursor-bound positions; explicit unavailable if source changed |
| Specific IDs | Bounded ID list within one connection/chat | Per-ID found/missing/deleted status; no invented records |
| Search term | Query text, chat/date bounds, limit | Local indexed search results and continuation; term is transient content |
| Date | Calendar date and explicit timezone | Half-open UTC interval result with original timestamps |
| Date range | From/to UTC instants and count | Stable ordering by source timestamp plus source ID tie-breaker |

Memory-generation context requests go to the current chat-upload lease holder, with the worker/chat generations and call ID bound to each response. Cancel or reissue outstanding calls when that holder changes. Suggestion-only read context may use a reachable authorized device with a request-bound fence; it must not start memory ingestion or bypass the per-chat upload lock.

No unbounded “fetch all” tool. Large histories use repeated budgeted pages with deduplication and continuation. Providers see normalized text and admitted evidence references; attachments go through the approved preprocessing path first.

## RPC lifecycle

1. Server authorizes the exact source scope and remaining job/tool/token budget.
2. Send a versioned WSS request with a unique call ID and deadline to a reachable owning device, or satisfy it from authorized scratch.
3. Client validates the request/session, queries only permitted local source data, and streams bounded pages with IDs/revisions/completeness.
4. Ingest validates response ownership, request binding, size, and fence before admitting temporary evidence.
5. Return explicit complete/partial/missing/deleted/offline/cancelled states. Do not fabricate absent history.
6. Cancel outstanding calls when the job terminates or access is revoked. Purge source text, search terms, tool results, and media transcripts before unlock.

Model content is untrusted. Authorization and call/byte/token/deadline limits are enforced by code outside the prompt. Live/history/provider concurrency must not multiply the configured budgets. No sending, billing, assignment mutation, or connector-login tools are exposed to the model.

## Acceptance

Both pipelines execute identical tool fixtures; verify previous/next/negative offset/date timezone boundaries, duplicate IDs, source edits during pagination, disconnected client, late response after fencing, revoked group, oversized result, wrong-device response, and a malicious attempt to fetch another member's raw messages. Inspect logs/caches after unlock for raw context or search-term leakage.
