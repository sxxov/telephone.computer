# Entire-history imports

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: required by C25. Support large available histories without assuming every connector can retrieve every historical message or attachment.

## Import contract

The device discovers source history capabilities, builds a durable metadata-only manifest/cursor, and streams bounded owner/chat/day chunks. Show discovered, fetched, processed, failed and unavailable coverage separately; an exhausted source API is not proof that the source account's entire lifetime history was available.

- Keep only active pages/media in working memory; use local indexed storage and backpressure.
- Keep fetched text in local indexed history. Download media only when needed for viewing, sending or an authorized processing job; cache it on demand. Pin files still required by local sends or uncommitted upload/replay obligations rather than evicting them as disposable cache. Text/source references remain usable when historical media is unavailable.
- Include overlap windows and stable source IDs/revisions so live messages and imported pages deduplicate.
- Persist content-free per-tenant job receipts/checkpoints outside scratch, with the client retaining source replay capability until commit.
- Split huge conversations/days by messages/bytes/tokens and carry bounded overlap context; do not request an unbounded day from a provider.
- Complete each bounded reservation, then destroy its worker/volume and return a fresh slot. Continue the import with new reservations; never monopolize one worker for the whole account history.
- Prefer interactive ingestion/context over bulk imports with measured fairness. Exhausted pool returns the approved error; local retry/backoff is visible and bounded.
- Pause/cancel/resume by user action or resource limits. Cancellation triggers terminal scratch reset; completed receipts remain reusable.
- Include estimated import token/media cost and actual content-free usage/progress. Low pilot spend is a goal; no overall budget cap or unlimited paid usage promise has been selected.
- The first requesting paid group funds each tenant-scoped deduplicated job. Reuse committed owner-held memories across authorized groups without charging again for extraction.
- Ingest only chats authorized for paid AI. Free local filter membership does not authorize uploading its contents.

For iOS 26, evaluate user-started continued-processing/background-transfer facilities for fetch/import continuation, but tolerate OS expiry, suspension and termination. WSS need not remain alive indefinitely. Resume from checkpoints and repeat only uncommitted work.

## Proposed acceptance workloads

Use synthetic fixtures spanning years, at least one million text messages across chats, very large individual days, unavailable old media, out-of-order edits/deletes, and live arrivals during import. This is a test scenario, not a user quota. Verify bounded memory/disk, progress correctness, cancellation, app kill/restart, worker replacement, deduplication and import-to-live fairness. Measure a 100k-message milestone first; scale to the full scenario with a recorded resource/cost budget.
