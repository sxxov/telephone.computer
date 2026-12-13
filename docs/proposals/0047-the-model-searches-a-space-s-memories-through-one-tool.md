# 0047 · The model searches a Space's memories through one tool

**Status.** Accepted by the chief architect on 2026-12-14, and amended the same day (see "Amendment: every answer
searches at least once"). It holds the RFC words of the ruling under `plan/features/suggestions.md`'s last "Chief
architect:" line, so builders copy them and do not reword them. **Author.** Chief architect, ruling that line for the
memory outcome (proposal 0043). **Tickets.** V2-377 (slice 8), V2-19 (slice 9), V2-382 (slice 10) and, for the
amendment, V2-380 (slice 3).

## Problem

The owner ruled (G6, 2026-12-09; SU-4, BI-4, C134) that the model searches the Space's memories as often as it needs
while writing options or answering Ask. An answer makes at most 20 searches, and each counts one message on top of the
five. The ruling under the feature file's line says how. The RFC text it changes falls in three groups:

- **Named by the line:** RFC §7.5's Context paragraph and "§7.4's task registry line". That second one is §7.5's
  "Kept verbatim" list, since §7.4 has no task registry. §7.5's Retrieval bullet follows from the line's item (6).
- **Named by proposal 0046's ruling (finding 5):** §7.6's conditional write.
- **Named by neither:** §7.11's hot-path row, "Suggestion miss or Ask: 1 request: N local file reads, 1 LLM call,
  1 conditional write". An answer now makes up to 21 model calls and 20 searches. That row is why this proposal exists.

The ruling also finds two places that need no change:

- §7.4's hardening option. Its search step runs once a search and crosses the pipe as `ContextFn`'s query does. That
  paragraph leaves the binding to the security engineer, for when the option is built.
- §2.1's T7. Search results are quoted as data, as memories are, and SU-4 bounds the searches.

## The RFC words

### In slice 8's commit (V2-377)

§7.5, "Kept verbatim", the first two items become:

> - the prompts (`common/llm/prompts/*.md`) with their revision hashing, except that `generate_suggestion` replaces
>   v1's paragraph on the device's context tools with one on its `search_memories` tool;
> - the task registry: model `gpt-6-luna` per C81, effort, caps, timeouts; `generate_suggestion` also offers its one
>   tool;

§7.5, "Retrieval at Space scale": the first candidate becomes "FTS5 BM25 over the terms of the model's query (C105
tokenization);". "reranked exactly by vector" becomes "reranked exactly by the query's embedding".

§7.5: the Context bullet stays as it is. A new bullet follows it:

> - **Space memories.** While writing options or answering Ask, the model searches the Space's memories on the server
>   through one tool, `search_memories(query)`, as often as it needs (SU-4). The device is asked nothing more.
>   - An answer starts with one control read: authz's paid decision, the Space's month, the target's flag and its
>     `target_rev`.
>   - `server/ingest` runs the loop and embeds each query. Each search is one Space search, which decides its grant
>     and reads its epochs in one control read (§7.6).
>   - An answer makes at most 20 searches. A round's calls past the 20th run none, and the call after offers no tool,
>     so every answer ends in options.
>   - Refs are numbered across the answer. An option cites only memories the answer showed, and every memory shown is
>     a dependency of the answer's cache row (§7.6).
>   - An answer ends with one control write: its count, five messages plus one a search, whether or not it wrote
>     options (BI-4), and for a generation the cache write.
>   - An answer leaves the server only as the cache holds it. Each caller of a generation answers what the cache
>     answers it after that write, and Ask answers only if the cache write's check passes.

§7.11, the row "Suggestion miss or Ask", its v3 column:

> 1 request: 1 control read, then up to 20 searches (each 1 control read and N local file reads) between up to 21 LLM
> calls, then 1 conditional write

### In slice 9's commit (V2-19), against V2-381's words

§7.6, "Conditional write". After "A row depends on every memory the generation was shown, cited or not.", add:

> An answer of several searches carries the `target_rev` its start read and, for each chat, the epoch read by the
> first search granted it, so a change between two searches refuses the write. The grant is decided at the write over
> every chat a memory shown came from.

Slice 9 lands after V2-381 and slice 8 does not need it. So §7.6 is edited once, over V2-381's words.

## Amendment: every answer searches at least once

Chief architect, 2026-12-14. The ruling and its evidence are under `plan/features/suggestions.md`, What is wrong,
"Slice 3's first paid run misses".

Slice 3's first paid run (20261213T203455Z) measured the loop as built: 61 of 145 answers wrote options without
searching. The memory cases among them lost 0.47 on judge_best, while the answers that searched scored at V2-376's
level. So an answer's first call offers `search_memories` with `tool_choice` "required", and every later call is as
before.

Unchanged: the tool, the loop, the bound of 20 and the count's rule. An answer now makes 1 to 20 searches over 2 to 21
calls, so it counts at least six messages (BI-4).

### In slice 3's commit (V2-380)

§7.5, "Space memories": the bullet's first sentence becomes the following. Its sub-bullets, as proposal 0049 left
them, are unchanged.

> - **Space memories.** While writing options or answering Ask, the model searches the Space's memories on the server
>   through one tool, `search_memories(query)`: an answer's first call must search, and later calls search as often as
>   the model needs (SU-4). The device is asked nothing more.

§7.11, the row "Suggestion miss or Ask", its v3 column:

> 1 request: 1 control read, then 1 to 20 searches (each 1 control read and N local file reads) between 2 and 21 LLM
> calls, then 1 conditional write

## Cost to undo

Restore the five passages above, and go back to one search before the call: the line's own undo. No wire field
changes. The comments on `GenerateResponse` and `AskResponse` go back to one cause of "none".

To undo the amendment alone, the first call offers the tool as later calls do, and the two passages get back the words
they had before slice 3's commit.
