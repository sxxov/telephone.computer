# Memories and retention

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: per-chat immutable memory, historical sharing, and one-to-many source invalidations confirmed. C81–C83 select OpenAI and accept standard retention for authorized private-chat tests; production disclosure/residency remain open. See [provider policy](ai-provider.md).

## Durable memory model

| ID | Rule |
| --- | --- |
| M01 | Memory records are append-only domain history, distinct from database schema migrations. |
| M02 | Every record belongs to exactly one tenant/connection/chat, with stable ID, recorded time, source-date provenance, content and extraction version. C84 excludes a fact-effective date column; mentioned dates belong to linked calendar entries. |
| M03 | Each citation identifies connector type, stable connection/account ID, source conversation ID, source message ID, and source revision when available. Connector name alone is not globally unique. |
| M04 | A superseding record links explicitly to one or more prior records in the same tenant and chat. Never silently overwrite a fact. |
| M05 | Store vectors inside the owner's tenant DB with model/version/dimensions and a link to the memory. |
| M06 | Source-day grouping preserves timezone and transports known instants in UTC; deterministic half-open ranges avoid duplicate midnight boundaries. Date-only calendar values retain their date precision under M13. |
| M07 | Late arrivals/edits append new processing results; idempotent replay does not append duplicate memories. |
| M08 | Source deletion invalidates affected derived memories. Preserve the original history; append an invalidation record and exclude it from ordinary retrieval. |
| M09 | Account deletion can erase derived memories, vectors, suggestions, metadata, scratch, and associated provider artifacts according to the agreed deletion policy. |
| M10 | Every derived shared fact retains its owner and full chat provenance; group eligibility requires all contributing chats assigned; shared history is allowed. It does not become another member's unqualified personal fact. |
| M11 | Source edits immediately invalidate memories citing the prior evidence revision and affected suggestions, then automatically regenerate from the current revision when authorized context and capacity are available. Old history stays immutable. |
| M12 | Ingest-generated calendar history links to memories in the same transaction, with append-only predecessor links for changed ranges and explicit cancellations. Source invalidation does not assert cancellation or resurrect earlier ranges. |
| M13 | Date-only calendar mentions retain calendar dates labelled “time unspecified”, without invented midnight instants. Timed entries require an explicit timezone in source evidence; no owner/device default resolves an unzoned local time (C86/C87). |

Proposed tables: `source_refs` (metadata only), `memory_events`, `memory_citations`, `memory_supersessions`, `memory_invalidations`, `memory_active` (rebuildable projection), `calendar_entries`, `memory_vectors`, `processing_receipts`, `replyable_messages`, and `deletion_state`. Group-owned suggestion caches live in control storage, not tenant DBs. Projection/index maintenance may update derived tables while original memory event content stays unchanged.

Citation validity proves that a referenced source was present; it does not prove semantic correctness. Store uncertainty and attribution. Resolve contradictory statements as competing claims unless evidence establishes supersession. Do not infer that identical display names identify the same person.

C84 answers [Q49](decisions.md) with a companion calendar direction: retain trusted source-day processing and recorded-time provenance, and generate mentioned date/time ranges into linked calendar entries during ingest. Calendar entries share the memory transaction, receipt and fence semantics. An explicit cancellation appends null temporal fields referencing the current predecessor and a new cited memory; an update appends changed values linked to new memories. The reviewed [plan 008](../plans/008-ingest-calendar-history.md) specifies date/instant/range/cancel values, exact scoped head checks, semantic receipt replay and bounded owner projections. Memories have trusted source start/end bounds and no fact-effective date column. Never substitute device receipt time for original source time.

C86/C87 answer Q51/Q52: a known date without a time is still a calendar entry labelled “time unspecified”. Preserve its date precision rather than translating it to midnight UTC. A timed entry needs explicit timezone evidence; a local time without it cannot receive an assumed owner/device zone. The implementation plan must distinguish these cases from cancellation rows and retain unresolved evidence in the memory text.

## Storage classes

| Data | Client | Ingest scratch | Durable server |
| --- | --- | --- | --- |
| Network credentials / decryption keys | Native secure credential storage | Forbidden | Forbidden for source sessions; push-only credentials allowed in notifications |
| Raw message bodies / attachments | Local history and upload retry state | Temporarily, no app encryption; infrastructure encryption retained | Forbidden |
| OCR, transcripts, media descriptions, tool context | As needed | Same temporary policy | Only approved distilled memory content; no transcript archive |
| Dated memories / citations / vectors | Authorized cache | Processing output before commit | Owner's Turso DB |
| Replyable refs, revisions, dates, classification state | Local indexed cache | During processing | Owner's Turso DB |
| Generated suggestion text | Scoped draft/cache | During inference if required | Group-owned derived cache; cache expiry does not expire replyability |
| Identity, roles, entitlements, tenant routing | Minimal session/UI state | Minimal binding | Control DB |
| Operational metrics | Content-free | Content-free | Content-free |

Raw lifetime is bounded by the reservation lifecycle: processing completion or fatal failure triggers destruction of the scratch volume and worker instance, followed by fresh provisioning before unlock. Crashed workers follow the same reset path. Never admit another tenant to existing temporary data. No separate numeric raw TTL is selected. Bounded execution/retry deadlines trigger terminal failure; a lost heartbeat never makes a dirty worker available.

“No permanent raw messages” does not mean no sensitive information: memories, embeddings, drafts, and source references remain sensitive. User deletion must address them all.

C83 accepts OpenAI's standard provider retention for authorized private-chat testing. Application scratch deletion is not a promise of immediate provider erasure. Follow [AI05–AI08](ai-provider.md), including explicit response non-storage, scoped data access, the shared validation allowance and content-free operational evidence. Production disclosure/residency remains an explicit release decision.

## Invalidation and retrieval

Manual owner-triggered memory invalidation/correction is out of MVP scope (C57). Do not add a flag-wrong, edit-memory or invalidate-memory action as a workaround. Automated invalidations for source edits/deletions and account deletion remain as confirmed.

Source deletions append metadata-only invalidations using full source identity. Cache/retrieval revisions advance. Invalidate suggestions grounded in affected memories. Each memory may have many `memory_invalidations` rows, each with a foreign key to the memory event and the triggering metadata-only source reference where applicable. A deletion joins full source identity/revision through citations and appends invalidations only to associated memories. A memory citing several messages is invalidated when one cited source is deleted; unrelated memories are untouched. Keep source-reference tombstones so these FKs remain valid.

For edits, invalidate memories citing the prior evidence revision and automatically regenerate from the current source. Append corrected memory records and explicit supersession links where supported; a new source revision may instead yield no valid replacement. Never fabricate a replacement merely to close an invalidation. Old records stay in history. Invalidation does not wait for regeneration; affected memories/suggestions remain unavailable to ordinary retrieval while the source is offline, the pool is full, or processing fails. Retry through the existing bounded processing flow and recheck paid entitlement/assignment. Automatic regeneration does not authorize processing for free or paused groups.

Bind jobs and commits to source revisions so a late result for an older edit cannot reactivate invalid evidence. Deduplicate repeated edit events; an edit during regeneration must invalidate or reject the obsolete result. Backfills may arrive after a newer memory; retain trusted source-date provenance independently of commit order and mentioned calendar dates.

Group sharing is access to eligible owner-held records from assigned chats, not a copy operation; there is no group memory database. Members may browse these records, and suggestions may combine authorized records across members within the active group. Reject new extraction records spanning chats. Every contributing chat must be assigned for access, one assigned citation is insufficient if another contributing source is outside that scope. New extraction must reject cross-chat provenance. Chat removal is confirmed to revoke future access and invalidate dependent caches without deleting the owner's history. The 30-day paid-group recovery expiry deletes group state, not owner memory history; account deletion remains the confirmed memory-erasure operation. Proposed group-leave behavior does the same. Account deletion requires cleanup of retained suggestions containing the deleted tenant's information.

Confirmed: extraction creates memories within one owner/connection/chat; retrieval and suggestions may combine eligible memories across chats and members. Superseded memories remain visible in the history browser with strikethrough and links to replacements. Source-invalid records have distinct invalidation reasons; do not invent a replacement or imply every invalidation is supersession. Ordinary retrieval excludes invalid/superseded records.

## Retention acceptance

Inspect temporary SQLite main/WAL/journal files, attachments, processor temp directories, logs, crash dumps, tracing, model-provider artifacts, and backups. Crash/restart and worker replacement must not resurrect raw content. Destroy the old volume and worker, disable raw snapshots, and verify replacement uses a new clean volume identity. Without app-layer encryption, do not promise physical-media zeroization from SQL deletion, file unlink or cloud resource deletion; normal infrastructure encryption is retained.

Citation drilldown can show raw source text only when the requesting user is entitled and a reachable owning client/source can retrieve it. A group memory citation does not automatically reveal another user's original conversation.
