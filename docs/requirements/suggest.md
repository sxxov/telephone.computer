# Suggestion service requirements

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Status: group-owned caches, permanent replyability, reply-before-suggestion UI, and shared WSS context tools confirmed. Group membership authorizes cache readership. Model classification and explicit connector reply associations are confirmed by C47.

## Two independent paths

| ID | Requirement |
| --- | --- |
| S01 | Fast endpoint lists replyable message references for a bounded visible date range; it never waits for LLM inference. |
| S02 | References use owner-scoped connection, conversation, source message ID, timestamp, source revision, persistent replyability flag, source availability, and classification revision. |
| S03 | Client stores the index locally and reserves inline layout space before text arrives. |
| S04 | Suggestion request returns a valid cache hit or schedules bounded inference and exposes status/results. |
| S05 | Cache ownership and primary scope is the active paid group; identity uses canonical underlying account/chat/message IDs, membership and chat-assignment versions, canonical source revision, context revision, memory revision, model/prompt version, and conversation reply language. Owner-local connection aliases and viewer UI locale must not split the common cache. |
| S06 | Do not release stale results after replies, edits, source deletion, membership or chat-assignment changes, account deletion, or a conflicting newer generation. Replies invalidate stale suggestion text, not the permanent replyable flag. |
| S07 | Source context is ephemeral and owner-authorized. A cache miss after ingest reset must request it from a reachable authorized device over the shared WSS toolset or report unavailable. |
| S08 | Query and tool limits bind date range plus source identity; dates alone never authorize messages. |
| S09 | Generated suggestions are editable drafts. Explicit sending and acknowledgement remain connector/client operations. |
| S10 | Cache/queue single-flight scope prevents duplicate requests for the same validated generation key; cancellation and retries stay bounded. |
| S11 | Return a replyability watermark/completeness state so missing entries are distinguishable from “no reply needed.” |
| S12 | Index/list responses are paginated with stable opaque cursors bound to query and auth scope; duplicate timestamps use a stable tie-breaker. |
| S13 | Suggestions may combine authorized memories across members of the active group, without a group memory database. Never merge knowledge from other groups implicitly. |
| S14 | A model flags messages where replying would be useful; a positive flag is permanent. Actual replies are associated only through explicit connector reply-to links. |

Group-owned `group_suggestions` and `suggestion_dependencies` tables in control storage are the proposed physical cache location. Never store an authoritative suggestion cache in a tenant DB. A target chat must be assigned to the active group for both cache creation and reads. All Chats and free groups own no AI cache. A personal chat needs assignment to a separately created paid group for suggestions; there is no default-group cache destination. Same-account/network-group-chat members see one common set of suggestion options (C104), not sender variants. All current entitled group members may read these caches. Client-supplied IDs merely match conversation display locations; they are not an additional source-access security boundary. Validate membership, entitlement, assignments and memory validity before cache hits or returning in-flight results. Removing an assignment immediately prevents stale output; asynchronous purge alone is insufficient.

Canonical source identity distinguishes connector, network account/realm where needed, conversation and message/revision. Owner-local connection IDs are not comparable across users. Never merge by display name or assume every network uses globally unique thread IDs. Common suggestions must avoid unsupported viewer-specific identity/availability claims; sending remains explicit.

The published suggestion slot is unique per group/canonical chat/canonical message and holds that target's set of options (C104). Generation versions may vary with context/memory changes, but all readers use one current published version. Compare-and-set publication rejects stale concurrent generations; do not split active suggestions by local connection alias, requesting tenant, or viewer locale. Select reply language from the conversation/group context. Private composer/wand revisions do not replace the common published suggestion.

## Proposed endpoints

- `GET /v1/replyable?groupId=…&connectionId=…&conversationId=…&from=…&to=…&cursor=…`: metadata only, half-open UTC date range.
- `POST /v1/suggestions`: explicit message refs, active group, visible range, and accepted context revision; may return ready/pending/context-required/unavailable.
- `GET /v1/suggestions/:requestId`: proposed authorized generation status/result resource. The historical bounded-polling proposal is superseded by C92; the current upload flow uses its owned WSS completion event and one authoritative saved-terminal lookup (Plan049), rather than periodic status reads. Further generation-status delivery needs its reviewed contract.
- Shared [WSS context tools](context-tools.md): previous/next, offset, ID, search term, date/date range, with bound call ID, source scope, result budget and deadline. Response uses temporary ingest; no raw request logging.

Ingest remains the authority for replyability metadata; suggest reads it. Define a freshness schedule for classifying current incoming turns without waiting for a midnight batch.

Source-window tools can expand only the requesting owner's raw conversation. Another member's group-shared memory does not authorize fetching that member's raw messages. Bounded memory tools may retrieve eligible peer memories within the active group. A cold request needing raw context also depends on available ingest capacity; if the exclusive pool is exhausted, surface a controlled unavailable/retry state. Do not invent raw persistence in the suggest service to bypass the pool contract.

## Composer refinement — confirmed feature

Several alternative replies are shown (C104; `SUGGESTION_OPTIONS`, default 3); tapping one fills the composer. A magic-wand action accepts a further prompt to revise that draft. Proposed `POST /v1/suggestions/refine` receives the authorized source/context reference, active group, current draft text/revision, and user instruction. Raw draft/instruction context is transient; do not write request bodies to durable logs.

The response binds to the submitted draft revision. If the user types while the model runs, do not overwrite their newer text. Show the proposed revision for explicit acceptance or mark it outdated. Bound refinement tokens, attempts, latency, and cost; preserve the current draft on failure. Sending remains separate. Refinement changes the requesting user's composer draft, not the group's common suggestion options. Keep its text/instruction transient on the server; no tenant-owned authoritative refinement cache. Exact UI belongs in S01/U01.

The client keeps one draft per owner/chat across group views (C56). Preserve its text when switching groups. New requests use the currently active group's authorized memories; reject late output whose group/context no longer matches, even when the draft's text revision has not changed. Group cache identity stays group-scoped despite the shared local draft.

## Confirmed replyability and reply associations

Once a message is classified replyable, it remains so regardless of age or whether it has received replies. Preserve that flag across send/read events, cache expiration and history imports. Deleted/unavailable sources may prevent generation without rewriting the replyability history. A model performs the initial useful-to-reply classification; evaluate its precision/recall in F04 without turning later negative classifications into revocation. Actual replies use source-provided explicit reply-to links, not guesses from chronology, text or authorship. If a connector or history page lacks such links, show the available evidence and its coverage; do not invent associations. Do not reinstate unanswered-turn, latest-only, resolved-turn, or age-horizon exclusions.

## Layout contract

Metadata has four states: unknown, indexing, complete-with-candidates, complete-with-none. “No entry yet” is not proof of non-replyability.

Within the reply display, show actual replies first and the suggestion options after them, each as a single-line preview. Reserve a consistent suggestion slot before showing an indexed message row, or reserve a provisional slot while index coverage is unknown. New actual replies may intentionally change the reply list; asynchronous suggestion loading must not move existing content. On load/error, preserve the promised geometry for visible rows. Long text goes to the composer or an explicitly expanded surface; do not grow a skeleton into unlimited inline text.

Validate message-row coordinates and scroll anchor with delayed, cached, streamed, empty, and failed responses; test Dynamic Type and Android font scaling. Screen-reader announcements must not move focus.

## Proposed latency targets — not yet approved SLOs

Warm replyable lookup: p95 ≤150 ms server time in-region for a bounded page. Warm suggestion cache: p95 ≤200 ms server time. New suggestions: instrument queue/network/provider contributions before choosing a user-facing budget. No numeric new-generation promise without model evaluation and measured source workloads.
