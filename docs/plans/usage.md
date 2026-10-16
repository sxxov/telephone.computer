# Paid usage

One row per paid run: live tests, evals and cost samples (C92). Append only.

| Date | Card | What ran | Calls | Tokens in / out | Cost (USD) |
| --- | --- | --- | --- | --- | --- |
| 2026-10-12 | P1-06 | `turso-provider.live.test.ts`: create, migrate, open read and write, delete one Turso database | 5 Platform API calls + SQL | — | 0 (Turso free plan) |
| 2026-10-12 | P1-02c | Failed hosted spike attempt: created one owned candidate, stopped on an identity-parser defect before token minting or remote SQL; diagnostic inspection and exact-owned deletion verified 404 | 9 Platform API calls (4 initial + 1 diagnostic + 4 recovery); 0 token-mint calls; 0 remote SQL calls | — | 0 (Turso free plan, no spend) |
| 2026-10-12 | P1-02c | Corrected paired hosted spike: local and hosted suites, independent processes and baseline SIGKILL recovery; command exit 1, both owned databases deleted and verified missing | 14 Platform API calls (including 2 token mints) + synthetic remote SQL; SQL call count not separately captured | — | 0 (Turso free plan, no spend) |
| 2026-10-13 | P1-13 | `sentry.live.test.ts`: one content-free synthetic error event to the API Sentry project (HTTP 200) | 1 event | — | 0 (Sentry free tier) |
| 2026-10-13 | P1-09 | `openai.live.test.ts`: one real call per task (extract, replyability, suggestion, judge, refine, describe media, embed, transcribe), 8/8 pass | 8 | 2,243 / 306 | 0.000601 |
| 2026-10-13 | P1-10 | `bun run eval --task generate_suggestion --write-baseline`: 90 synthetic cases, generation plus judge, run `20261012T171537Z` | 180 | 494,168 request bytes; usage known for all calls | 0.019381 |
| 2026-10-13 | P1-17 | `bun run eval --task generate_suggestion`, run `20261012T172656Z`, prompt `873d24400bc2` (90 synthetic cases, generation plus judge) | 180 | usage known for all calls except one timeout in the last run (reserved cost counted) | 0.022051 |
| 2026-10-13 | P1-17 | `bun run eval --task generate_suggestion`, run `20261012T172954Z`, prompt `baf42a3b3eb0` (90 synthetic cases, generation plus judge) | 180 | usage known for all calls except one timeout in the last run (reserved cost counted) | 0.024100 |
| 2026-10-13 | P1-17 | `bun run eval --task generate_suggestion`, run `20261012T173248Z`, prompt `2fedc703a416` (90 synthetic cases, generation plus judge) | 180 | usage known for all calls except one timeout in the last run (reserved cost counted) | 0.025304 |
| 2026-10-13 | P1-17 | `bun run eval --task generate_suggestion`, run `20261012T173523Z`, prompt `1ebb123dc7ff` (90 synthetic cases, generation plus judge) | 180 | usage known for all calls except one timeout in the last run (reserved cost counted) | 0.024927 |
| 2026-10-13 | P1-17 | `bun run eval --task generate_suggestion`, run `20261012T173815Z`, prompt `6510cf9f8d7f` (90 synthetic cases, generation plus judge) | 180 | usage known for all calls except one timeout in the last run (reserved cost counted) | 0.026304 |
| 2026-10-13 | P2-05 | `bun run eval --task extract_window`, run `20261013T085207Z`, prompt `4d082846b4e1` (99 synthetic cases) | 99 | usage known for all calls | 0.010586 |
| 2026-10-13 | P2-05 | `bun run eval --task extract_window`, run `20261013T085329Z`, prompt `6885a4324136` (99 synthetic cases) | 99 | usage known for all calls | 0.010592 |
| 2026-10-13 | P2-05 | `bun run eval --task extract_window`, run `20261013T085456Z`, prompt `08c755088efb` (99 synthetic cases) | 99 | usage known for all calls | 0.010632 |
| 2026-10-13 | P3-04 | `bun run eval --task extract_window --write-baseline`, run `20261013T094133Z`, prompt `d3037cfb13d0` (108 synthetic cases) | 108 | 875,962 request bytes; usage known for all calls | 0.012448 |
| 2026-10-13 | P3-04 | `bun run eval --task generate_suggestion --write-baseline`, run `20261013T094310Z`, prompt `1b9209648dca` (99 cases, generation plus judge) | 198 | 846,630 request bytes; usage known for all calls | 0.022325 |
| 2026-10-13 | P2-06 | `bun run eval --task classify_replyability --write-baseline`, run `20261013T095016Z`, batched prompt `482619d629fe` (106 synthetic windows) | 106 | usage known for all calls | 0.011608 |
| 2026-10-13 | P2-06 | `bun run eval --task classify_replyability --legacy`, run `20261013T095122Z`, legacy `replyability-v1` one call per target (comparison) | 282 (2 failed) | usage known for all completed calls | 0.012618 |
| 2026-10-13 | P2-06 | `bun run eval --task classify_replyability`, run `20261013T100600Z`, prompt `482619d629fe`, 115 cases with attribution (4 provider timeouts; superseded) | 115 | 4 calls with unknown usage at reserved cost | 0.028550 |
| 2026-10-13 | P2-06 | `bun run eval --task classify_replyability --write-baseline`, run `20261013T100808Z`, prompt `482619d629fe` (115 cases) | 115 | usage known for all calls | 0.010538 |
| 2026-10-13 | P2-06 | `bun run eval --task classify_replyability --legacy`, run `20261013T100902Z` (comparison, one call per target) | 303 (1 failed) | usage known for all completed calls | 0.013181 |
| 2026-10-14 | P3-06 | `bun run eval --task generate_suggestion`, run `20261014T041557Z` (111 cases with role-labelled cross-member cases) | 222 | usage known for all calls | 0.025226 |
| 2026-10-14 | P3-06 | `bun run eval --task generate_suggestion`, run `20261014T041841Z` (111 cases with role-labelled cross-member cases) | 222 | usage known for all calls | 0.023602 |
| 2026-10-14 | P3-06 | `bun run eval --task generate_suggestion`, run `20261014T042150Z` (111 cases with role-labelled cross-member cases, baseline rewritten, prompt `a5d677779ae1`) | 222 | usage known for all calls | 0.025188 |
| 2026-10-14 | P2-09 | Live ingest sample: 200 windows (3,280 synthetic messages, 10 chats, en/zh/ms/code-switched) through the real model | 783 (201 extract, 200 classify, 382 embed) | usage known for all calls | 0.144754 |
| 2026-10-14 | P3-07 | `bun run eval --task refine_suggestion`, run `20261014T052257Z`, prompt `f97939962de0` (96 synthetic cases, refine plus judge) | 192 | usage known for all calls | 0.017619 |
| 2026-10-14 | P3-07 | `bun run eval --task refine_suggestion --write-baseline`, run `20261014T052450Z`, prompt `1ff85188a99d` | 192 | usage known for all calls | 0.018219 |
| 2026-10-14 | P3-10 | `bun run eval --task generate_suggestion`, run `20261014T051001Z`, prompt `d86affd067cd` (123 cases with 12 device-context cases; failed context_used) | about 250 incl. simulated device calls | usage known for all calls | 0.028832 |
| 2026-10-14 | P3-10 | `bun run eval --task generate_suggestion`, run `20261014T051417Z`, prompt `9b617f6f020f` (123 cases with 12 device-context cases; all pass) | about 250 incl. simulated device calls | usage known for all calls | 0.030982 |
| 2026-10-14 | P3-10 | `bun run eval --task generate_suggestion`, run `20261014T051722Z`, prompt `9b617f6f020f` (123 cases with 12 device-context cases; baseline, superseded) | about 250 incl. simulated device calls | usage known for all calls | 0.025868 |
| 2026-10-14 | P3-10 | `bun run eval --task generate_suggestion`, run `20261014T052037Z`, prompt `2888ff832e05` (123 cases with 12 device-context cases; baseline kept) | about 250 incl. simulated device calls | usage known for all calls | 0.030811 |
| 2026-10-17 | P3-18 | `bun run eval --task extract_window`, run `20261016T173627Z` (175 cases, 67 new remember/kind/small-talk cases in en, zh, ms; owner-approved, cap US$3) | per case | usage known for all calls | 0.019278 |
| 2026-10-17 | P3-18 | `bun run eval --task generate_suggestion`, run `20261016T173901Z` (135 cases, 12 new recall cases with real embeddings) | per case | usage known for all calls | 0.032444 |
| 2026-10-17 | P3-18 | `bun run eval --task extract_window --write-baseline`, run `20261016T174217Z` (baseline kept) | per case | usage known for all calls | 0.015443 |
| 2026-10-17 | P3-18 | `bun run eval --task generate_suggestion --write-baseline`, run `20261016T174407Z` (baseline kept) | per case | usage known for all calls | 0.027286 |
