# Paid usage

One row per paid run: live tests, evals and cost samples (C92). Append only.

| Date | Card | What ran | Calls | Tokens in / out | Cost (USD) |
| --- | --- | --- | --- | --- | --- |
| 2026-10-12 | P1-06 | `turso-provider.live.test.ts`: create, migrate, open read and write, delete one Turso database | 5 Platform API calls + SQL | — | 0 (Turso free plan) |
| 2026-10-12 | P1-02c | Failed hosted spike attempt: created one owned candidate, stopped on an identity-parser defect before token minting or remote SQL; diagnostic inspection and exact-owned deletion verified 404 | 9 Platform API calls (4 initial + 1 diagnostic + 4 recovery); 0 token-mint calls; 0 remote SQL calls | — | 0 (Turso free plan, no spend) |
| 2026-10-12 | P1-02c | Corrected paired hosted spike: local and hosted suites, independent processes and baseline SIGKILL recovery; command exit 1, both owned databases deleted and verified missing | 14 Platform API calls (including 2 token mints) + synthetic remote SQL; SQL call count not separately captured | — | 0 (Turso free plan, no spend) |
