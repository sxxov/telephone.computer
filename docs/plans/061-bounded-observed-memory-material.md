# Read complete bounded multi-memory suggestion material

Status: **Implemented; focused local verification passed; live060B remains pending**. 2026-10-07, Asia/Kuala_Lumpur. Principal selected the direction and Sol approved resolved source fit and the actual implementation diff. Sol identified the additional protected control HTTP4096byte gate; the reviewed specification includes both transport boundaries. This corrects the ordinary second-memory failure discovered during [Plan060](060-whatsapp-live-local-handoff.md). It does not itself authorize live restart, saved-batch rebinding, new inference, or completion claims. Those require the separate continuation and planned-upgrade specifications.

## Approved references and scope

Principal approved the current candidate retrieval, suggestion context, observed-work storage/contracts/control code and tenant-retrieval, reply-suggestions and api-contracts workflows as references. Root inspected their actual source. The current candidate reader selects one memory per chat; observed material rejects its further-page signal, and the independent memory-head reader rejects two current memories. The actual worker separately limits group material to4096 bytes. These are distinct gates.

One request may contain up to8 eligible active memories across up to8 visited assigned chats,8 citations per memory/64 total, a64KiB group-material transport result, and the existing32KiB assembled model packet. Retain candidate8KiB, calendar100 current leaves per memory,5second candidate deadline, observed step8192byte request and other observed reads4096byte bounds. These are work bounds, not group/history/product limits. An incomplete observed window does not dispatch a suggestion or claim full coverage. Keep the current owner-only observed-group restriction and historical accepted-terminal reads.

## Resolved files

| Path                                                                                                                                                         | Reason                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/memory/src/retrieve.ts`                                                                                                                            | Bounded multiple candidates per assignment, explicit overflow, bounded citation lookahead, revalidate every visited assignment including empty chats |
| `packages/suggest/src/context.ts`                                                                                                                            | Count distinct assignments; permit repeated identical assignment provenance and reject conflicting provenance/duplicate owner-memory evidence        |
| `packages/storage/src/observed-work.ts`                                                                                                                      | Ordered per-chat memory sets and projection/full-state proof; aggregate bound and final transactional drift checks                                   |
| `packages/storage/src/tenant.ts`                                                                                                                             | Capture the nested memory proof arrays before queued writer finalization, preserving existing caller ownership                                       |
| `packages/contracts/src/observed-work.ts`                                                                                                                    | Strict new head cardinality and dedicated group-material result byte bound                                                                           |
| `packages/control/src/ingest-reservations.ts`                                                                                                                | Couple exact model candidate projection to independent pinned proofs, version aggregate digests, preserve every memory dependency                    |
| `packages/control/src/http.ts`                                                                                                                               | Apply the same dedicated64KiB bound at the actual protected control response boundary                                                                |
| `packages/ingest/src/server.ts`                                                                                                                              | Apply64KiB only to actual `observed-work/group_material` streamed result reader                                                                      |
| `tests/memory/retrieve-candidates.test.ts`, `tests/suggest/context.test.ts`                                                                                  | Multiple memories,8/9 overflow, assignment provenance/empty-chat authorization                                                                       |
| `tests/storage/observed-work.test.ts`, `tests/contracts/observed-work.test.ts`                                                                               | Exact ordered proof sets, drift and schema/UTF-8 boundaries                                                                                          |
| `tests/control/http.test.ts`, `tests/ingest/context-transport.test.ts`, `tests/ingest/observed-work.test.ts`, `tests/integration/observed-work-path.test.ts` | Actual control response/streamed RPC bounds and no-egress model/terminal integration                                                                 |
| `docs/plans/061-bounded-observed-memory-material.md`, `007-current-test-handoff.md`, `ledger.md`                                                             | Reviewed scope and actual verification evidence                                                                                                      |

The actual worker transport fixtures live in the existing context-transport/observed-work suites. No new compatibility option or alternate product mode is proposed.

## Step-by-step implementation

1. Keep the existing8-assignment roster and access cursor. Within each visited assignment, query at most the remaining total-memory allowance plus one current eligible row using the existing active/source-valid predicate. Canonical memory order is **source_start_at DESC, recorded_at DESC, id DESC**, matching ordinary owner memory projection. Even when remaining allowance is zero, query one row: a nonempty later chat is overflow, never an empty chat. Each selected memory reads at most9 ordered citation rows; more than8 marks that chat over budget. Keep candidate byte validation. Report furtherMemoryPages once per chat with eligible rows beyond this bounded selection. Visit and revalidate all roster assignments, including unavailable or zero-memory reads; require identical owner, epoch, canonical chat and current scope. No truncation may make this observed path report complete.

2. In context assembly, replace the assignment-ID set with a map from assignment ID to owner/canonical-chat/epoch. Identical repeated provenance is valid; any difference is conflicting evidence. Keep `(ownerTenantId,memoryId)` duplicate rejection, citation uniqueness and8/64 limits. Compare visitedChats against distinct candidate assignments rather than candidate count. Keep32KiB packet validation before provider construction.

3. Replace nullable one-memory heads with explicit bounded sets. Add a domain-level projection digest consumed by both storage and control, taking the existing shared `GroupMemory` shape. This is necessary because matching IDs from two separate reads does not pin the text actually sent to the model.

```ts
interface ObservedChatMemoryHead {
  chat: CanonicalChatRef;
  memories: {
    memoryId: string;
    projectionDigest: string;
    headDigest: string;
  }[];
}
// Every visited chat has one record; genuine emptiness is memories: [].
// Sum of memories across all records must be <= 8.
```

`observedMemoryProjectionDigest(memory: r<GroupMemory>)` hashes the exact id, content, recorded/source times, extraction version and canonical ordered citation IDs under `telephone.observed-memory-projection.v1`. The existing per-memory full-state head digest additionally pins connection/chat and all bounded current calendar leaves; keep its existing v1 domain because its individual tuple does not change. Read at most remaining+1 eligible memories per chat and reject overflow. Read at most9 citations and101 calendars per selected memory and reject over-budget data. Preserve chat uniqueness, canonical order, aggregate8 and8192byte finalization input validation. Final fenced transaction rereads all chat sets and compares order, IDs, projection digests and full-state digests. This rejects added/removed/invalidated/superseded memories, empty→nonempty, text/citation/calendar/source drift before publication.

4. Control compares each assignment's complete ordered candidates to that chat's ordered proof list, including exact projection digest. Require candidate assignment epoch, owner and canonical chat to match the visited assignment. Derive target memory revision and material digest from all ordered sets under new aggregate domains `telephone.observed-suggestion-memory.v2` and `telephone.observed-group-material.v2`. Preserve immutable old receipts; do not rewrite accepted/cache history. Existing dependency construction must retain every candidate and citation. Recompute/validate material in final fenced commit as before, now with the full sets.

5. Define `MAX_OBSERVED_GROUP_MATERIAL_BYTES = 64 * 1024` beside existing contract bounds. Only `ObservedGroupMaterial` and its two actual transport boundaries use it. The protected control HTTP observed-work response gate also currently returns pending for any non-prior_heads result over4096bytes; select the dedicated64KiB limit only for `input.kind === "group_material"` there. Strict head arrays are1..8 chats,0..8 memories each, and aggregate<=8. Individual IDs/digests retain existing validators and unknown properties remain rejected.

```ts
const responseLimit = path === "observed-work"
  ? body.kind === "prior_heads" ? 256 * 1024
    : body.kind === "group_material"
      ? MAX_OBSERVED_GROUP_MATERIAL_BYTES
      : MAX_OBSERVED_READ_BYTES
  : /* existing other-path limits */;
```

The actual streamed reader retains fixed byte allocation, strict UTF-8 decoding, cancellation, deadline and HTTP denial handling. No global response-buffer enlargement. Oversized schema material returns pending before model dispatch; oversize transport throws/cancels before parsing/provider work.

6. Delegate only focused test hunks after Sol approves this resolved spec. Root implements application changes. Exercise2memories in one chat;8valid total;9th memory including a later nonempty chat;9th assignment; empty chat authorization revocation; repeated consistent/inconsistent owner/chat/epoch; duplicate owner-memory and valid cross-owner same-ID evidence; empty→nonempty/add/remove/content/source/citation/calendar drift; exact UTF-8 material schema and actual streamed RPC byte boundaries; unchanged4096byte other reads; both dependencies and authoritative terminal on the no-egress integrated path. Keep tests meaningful and bounded.

7. Run focused changed suites, root lint/typecheck and required lint regression. Sol reviews actual diff. Keep live060 parent, native B upload, journal and provider budget untouched while the separate new continuation/upgrade contracts are reviewed. This fix alone is not live B proof.

## Open review details

- The existing `readOwnerActiveMemories` citation fetch is unbounded and serves ordinary memory pagination. Do not silently truncate that product reader. Candidate-specific bounded queries in `retrieve.ts` will use the same existing active/source-valid predicate and projection fields with9-citation lookahead. This avoids a compatibility flag or changing normal pagination semantics.
- Candidate roster order remains assignment-ID order. With multiple memories, an earlier assignment may consume the bounded evidence allowance; later nonempty chats explicitly report incomplete. This observed slice refuses incomplete material. General relevance/page-quality changes are outside this correction.
- The new projection digest is an internal derived proof, not a new public HTTP route or persisted historical-row migration. Its two production consumers justify the shared domain function.

## Local verification checkpoint

Root implemented the reviewed scope; Sol reviewed the actual production diff and found no blocking defect. Bun1.4.2 focused contract/retrieval/context/storage/coordinator plus required lint regressions pass90tests/871assertions. Existing memory projection, suggestion-kernel and actual control HTTP tests pass3/106. The authenticated worker integration passes the exact64KiB group-material boundary with multibyte memory text, rejects one byte over before suggestion dispatch, and retains the separate4096byte ordinary observed-result boundary. A second actual Go Store/control/worker synthetic integration passes1/25: two active memories from one chat reach both suggestion requests, all four publication dependencies are retained, both cited calendar entries persist, and the batch reaches authoritative ALL/native ACK.

The first new integration fixture mistakenly used identical date-only from/to values, violating the existing exclusive-end date contract; it truthfully remained received with no terminal. Root corrected only that synthetic fixture's end dates; the isolated corrected flow passes. No production validation was relaxed. Root lint and typecheck pass at this checkpoint; no current whole canonical rerun or live060B proof is claimed. The live parent is still running generation5 AVAILABLE with5known/0unknown/0in-flight and7of12calls remaining. The exact unresolved native B obligation is preserved for the separate reviewed continuation/upgrade.
