# Devices and per-chat upload leases

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: C50/C53/C54 confirm phones-only MVP, independent source links and notifications, and one device streaming a given chat for memory summarisation at a time. The lease mechanics below are the implementation proposal; no device or concurrency proof has run.

## Device behavior

- Support multiple signed-in phones. Each links directly to the source network where supported and keeps its own source credentials/history locally.
- Chat-upload lock ownership does not control reading, sending or receiving notifications. There is no permanent writer-device role or manual role-transfer UI.
- Connector-specific linking limits and history availability must be recorded in F01; an unsupported source does not justify inventing a raw-history relay or server archive.
- Local free filters remain device-only. Paid memberships/assignments come from the control service; connector aliases on different devices must resolve to stable owner/chat identities.
- Retain fetched text on each device and cache attachments on demand (C59). The cache is removable; pending send/upload files are not disposable cache. Direct source linking is not a promise of complete historical recovery on a new phone. Replacement phones use the selected source-native linking/history mechanisms; no custom transfer/export feature is added to MVP. See [recovery research](../research/2026-09-27T22-08-09.source-native-history-recovery.md).

## Two levels of exclusivity

| Level | Scope | Purpose |
| --- | --- | --- |
| Ingest reservation | One tenant owns an entire clean worker/volume | Keep different users' temporary content isolated; fixed pool exhaustion still errors |
| Chat-upload lease | Tenant plus canonical underlying chat, inside that reservation | Admit raw streaming for memory summarisation from one device/session at a time |

Lock identity excludes the application group and device-local connection alias. The same owner's chat appearing in two paid groups or two phone sessions must contend on one lock. It is tenant-scoped because memories and ingestion ownership are per user; it does not block a different tenant from processing that tenant's independently accessible source history.

One tenant's bounded authenticated device sockets may use its single reservation. Different devices can upload different chats to the same worker. Resolve the existing reservation before allocating capacity; a busy chat lock does not allocate another worker or give access to another tenant's reservation.

## Proposed lease protocol

The active worker owns `chat_upload_leases` in scratch SQLite. Each lease binds canonical chat, authenticated device/session, lease ID, generation and server-side expiry to the reservation's worker fence. Keep lock acquisition/renewal/release and upload admission serialized in the same authority. A cached control-plane check followed by unchecked raw admission is insufficient.

1. An authorized device requests the lock for a paid-eligible owner chat.
2. Atomic acquisition grants a free/expired lock or returns a distinct `chat_upload_locked` response. Do not silently choose a permanent primary device.
3. The holder renews while actively uploading. Exact expiry/renewal intervals are measured operating parameters.
4. Every batch/media chunk is bound to the current worker fence and chat lease generation. Recheck before admission; reject stale, expired, revoked or wrong-device submissions.
5. Release on completion/cancellation/disconnect when observable. Expiry lets another eligible device acquire; the old holder cannot resume with its stale token.
6. Worker terminal reset invalidates every chat lease. A new worker/reservation requires new leases, even if local generation counters happen to match.

Losing an upload lease stops additional raw admission; it does not invalidate already accepted evidence or cancel valid server-owned processing. Accepted jobs may finish under the current worker fence, authorization and source revisions. A successor consults durable receipts/current jobs before replay; deduplication remains by tenant/source revisions/extraction version, not the uploading device or group. Partial unaccepted uploads carry no durability promise.

Memory context requests bind the active lease holder and generation. Cancel/reissue outstanding device calls after a holder change. Suggestion-only context reads use authenticated request bindings and do not themselves authorize a memory-upload stream.

The upload lease is not the worker cleanup gate. Complete all accepted obligations in the bounded reservation or record failure/replay obligations, then run the already approved destroy-volume/destroy-instance/fresh-replacement path. Device handover must not turn the reservation into indefinite raw storage.

## Acceptance

- Two devices racing for the same owner/chat produce one holder; local aliases and different paid groups do not bypass exclusivity.
- Different chats can use different devices while the whole Machine remains exclusive to one tenant.
- Expiry/reacquisition, delayed renewal, network partitions and old sockets never admit two valid streams for the same chat.
- A phone disconnect does not discard committed receipts or valid accepted server jobs; no duplicate extraction charge on replay.
- Worker reset rejects every old chat token; no other tenant enters before fresh replacement is verified.
- Reading/sending and per-device notification delivery work independently of upload-lock ownership, subject to demonstrated source-network capabilities.
