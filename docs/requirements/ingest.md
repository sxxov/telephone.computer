# Ingest service and destructive reset lifecycle

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: whole-machine pooling, delete-before-unlock, and fresh-instance/volume replacement confirmed. No standalone numeric raw TTL is selected.

## Responsibilities

`packages/ingest` exclusively serves one authenticated tenant per reservation, accepts bounded WSS message/media batches, uses local scratch SQLite/files, normalizes media, processes per-chat source-day jobs, commits cited memories in the owner tenant DB, and records permanent replyability metadata. Free local groups never trigger server AI ingestion. The first requesting paid group funds each tenant-scoped deduplicated processing job; other authorized groups reuse the resulting memories without another extraction charge. Persist the paying-group claim with the content-free job metadata before inference.

## Invariants

| ID | Requirement |
| --- | --- |
| I01 | Bind each reservation to its tenant, worker, volume and fencing generation. Authenticate every participating device/session separately; chat-upload leases bind device/session and canonical chat. Reject stale worker generations at final persistence. |
| I02 | One tenant reserves a whole clean Fly Machine. Fixed pool exhaustion returns an explicit error; no silent waiting list, shared worker, or pool expansion. |
| I03 | Authenticate before WSS upgrade; bound frames, bytes, media, jobs, concurrent requests and disk. |
| I04 | Normalize stable source IDs/revisions and occurred/observed timestamps; deduplicate live/history overlap within the tenant. |
| I05 | Atomically persist scratch receipt and local job scheduling before temporary acknowledgment. |
| I06 | Client retains replay capability until durable derived commit. Scratch acknowledgment is not a durability promise. |
| I07 | Partition jobs by owner/connection/chat/date/timezone and source revision set; split large days into bounded chunks. |
| I08 | Prioritize live work over history fairly. A completed day may receive later arrivals; never wait until midnight to classify live messages. |
| I09 | Memory/suggestion pipelines use the same bounded read-only WSS context tools, with source authorization outside the model. |
| I10 | Validate structured date-to-memory output, admitted citations, chat boundary, source dates, and same-chat supersession references. |
| I11 | Commit memory/provenance/projection/receipt atomically under a current fence in the owner DB. |
| I12 | At-least-once replay with deterministic job keys/receipts; no claim of exactly-once inference. |
| I13 | Success, fatal failure and crash all lead to destruction of the old worker and scratch volume, then a fresh instance/volume before unlock. |
| I14 | Old sockets, jobs and provider callbacks cannot write after terminal fencing. A lost heartbeat never makes dirty capacity available. |
| I15 | Backpressure and bounded deadlines/retries prevent unbounded accepted obligations. Unknown cleanup/replacement state stays unavailable. |
| I16 | Atomically claim one funding group per deduplicated owner/source-revision/extraction-version job. Other authorized groups reuse the work; never duplicate extraction solely because group IDs differ. Recheck funding entitlement/assignment at admission; revocation cancels further unauthorized work without silently transferring charges. |
| I17 | One device at a time may upload a given owner chat for memory summarisation. Serialize lock acquisition/renewal/release and raw admission under the worker fence plus chat-lease generation. Reject expired/stale holders; group IDs and local device aliases do not split this lock. |

For I04, the device-local `observedAt` field records its wall-clock time when this installation first durably stores an exact local event. It is preserved on replay; rows created before the field existed remain unknown. UTC encoding does not establish clock accuracy, monotonic order, source revision order, account ownership or server receipt time. The local sequence remains the page cursor. A trusted ingest normalizer still has to establish source chronology and authorization separately.

**I07/I08 implementation interpretation, reviewed under C72/C77 on 2026-10-03:** a product job can complete for an exact immutable, authenticated and admitted observed chat/day/chunk input set. Freeze its exact membership and source/prior-memory/calendar heads; a local high-water alone is insufficient. Completion requires all declared evidence and necessary normalized context, every required derived receipt, settled barriers and final source/fence/authorization checks. It does not require proving that no unseen or future remote observation exists. Later genuinely new observations create necessary new work; exact duplicates reuse source/extraction receipts, and edits/deletions invalidate affected dependencies.

Keep history-blob examination/admission, exact derived-job completion and available-history coverage through a stated observation boundary as separate outcomes. Only derived-job completion clears that job's exact producer replay obligations. A known gap affecting required material keeps the job incomplete; an unrelated history gap can coexist with a completed separately declared job but stays visible. Completion never clears unresolved notices, missing members or unprocessed chunks, or upgrades partial/unavailable history coverage to complete. This clarifies the existing source-revision snapshot and later-arrival requirements rather than adding a new owner decision; [Plan038](../plans/038-one-observation-to-common-suggestion.md) and [Plan041](../plans/041-bounded-whatsapp-history-observation.md) retain before-code review gates.

## Reservation and commit

Follow [the two-level lease contract](devices-and-chat-leases.md). The whole Machine remains exclusive to one tenant; bounded authenticated sockets from that tenant may share it. Different devices can hold different chat-upload locks within that reservation. Existing reservations are resolved before requesting another pool slot; a chat-lock conflict does not allocate another worker.

Atomically reserve a clean pool slot in control storage, with uniqueness on active tenant and Machine. Establish the corresponding generation in the tenant DB before admitting uploads. Interrupted activation is reconciled explicitly; there is no distributed transaction across control, tenant and scratch DBs.

At derived commit, verify/update the current fence in the same tenant transaction as the idempotent receipt and memory changes. A cached control check followed by an unrelated tenant write is insufficient. Keep content-free import/job/commit state outside scratch so volume destruction does not erase recovery evidence.

## Terminal reset — same path for success, fatal failure, or crash

Proposed manager lives in `control/recycle.ts`; it holds narrowly scoped Fly lifecycle permissions. The worker does not decide that its own cleanup succeeded or destroy shared control/tenant storage.

1. Persist terminal outcome and commit receipts or replay obligation; fence the old generation and stop new admissions.
2. Close source sockets, cancel calls where possible, and reject all late provider/tool results.
3. Stop/destroy the old Machine and destroy its exact scratch volume. Do not substitute SQL deletes, restart, volume detach, or reuse of the existing volume.
4. Reconcile resource deletion through Fly API state. Failure/unreachable/ambiguous state quarantines the slot; retry only the identified slot resources.
5. Provision a new volume and fresh Machine from the clean image, with raw snapshots disabled and normal infrastructure encryption retained. A replacement consumes the existing fixed pool slot; it does not expand capacity.
6. Verify new Machine/volume IDs, empty scratch, no inherited sockets/process state, and a successful clean boot before setting available/unlocked.

All raw SQLite main/WAL/journal, media, processor temp and context artifacts must live within the destructible scratch boundary; destroying the instance also discards writable root state. No raw snapshots, crash dumps, logs or image layers. No unrelated volumes are eligible for deletion. Fly control-plane completion is evidence of resource lifecycle, not a claim about physical-media zeroization.

A watchdog identifies missing/stalled workers and begins this same terminal reset; exact heartbeat/job deadlines are operating parameters to measure. Do not require an unreachable worker to report its own fatal failure. Multi-day imports consist of bounded reservations with durable checkpoints, not one worker held for the whole library.

## Wire/event flow

1. Client writes source cursor/outbox locally and requests a paid, owner-scoped reservation.
2. Resolve the tenant's active reservation or reserve a clean slot; return WSS endpoint/worker fence, or proposed HTTP 503 `ingest_pool_exhausted` immediately. Acquire the canonical chat-upload lease before streaming for summarisation; conflict returns a separate bounded lock-busy response.
3. Stream bounded message batches carrying chat-lease identity/generation, and binary attachment chunks with integrity/completeness markers; no base64 whole videos in JSON.
4. Return `received` after local transaction. Freeze a bounded input revision set and process it.
5. Model returns source-date buckets of candidate facts, citations, attribution/uncertainty and supersession IDs. Server creates canonical memory IDs; empty output is a valid processed result.
6. Return `committed` only once required derived jobs are durably resolved. Client may clear corresponding retry records.
7. Once reservation work completes, run terminal reset and unlock only after clean replacement.
8. Missing raw scratch yields `reupload_required`; preserved receipts prevent redoing already committed work. If the owning device/source cannot replay, expose that limitation.

## Verification

Pool/tenant races; old worker finishing after replacement; crash before/after commit; lost acknowledgment; media interruption; disk full; duplicate chunks; huge days; timezone boundaries; provider-invented citations; access revocation; account deletion; manager crash at every destroy/create boundary; failed volume destruction; orphan resource reconciliation; no new tenant admitted until replacement is verified. Audit scratch, logs, snapshots and processor temp paths.
