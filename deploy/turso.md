# Turso plan

> **Retired on 2026-12-13 (V5-02).** Every database and group named below is destroyed, and the owner cancels the Developer plan. v3 uses no Turso: its server keeps SQLite files on a Fly volume (RFC §7.2).

Which databases the production stack uses on Turso, how each is created and reached, and what it costs. Prepared for C129. Production spending is approved (C141) and staging runs under C133. The runbook that uses this plan is [README.md](README.md); the keys are in the [secrets manifest](../scripts/secrets-manifest/index.ts) ([secrets.md](secrets.md) explains it).

## Databases

All databases use Turso's libSQL engine (target section 11, C115: MVCC is a no-go) in the Turso organization `telephone-computer`, one group per environment: `staging` and `production`, both in `aws-ap-northeast-1` (Tokyo, C141). The table below is production's; staging's databases are `telephone-computer-staging-control` and `telephone-computer-staging-relay` in the group `staging`.

| Database | Name | Created by | Reached with | Used by |
| --- | --- | --- | --- | --- |
| Control DB | `telephone-computer-control` | the owner, once, with the CLI | `CONTROL_DB_URL` and `CONTROL_DB_AUTH_TOKEN` | the API replicas and its release command |
| Registration store | `telephone-computer-relay` | the owner, once, with the CLI | `REGISTRATION_DB_URL` and `REGISTRATION_DB_AUTH_TOKEN` | the notification relay replicas |
| Tenant DB, one per user | `t-<tenant id without dashes>` | the API's `provision_tenant` control job, through the Platform API | `libsql://<hostname>` from the control DB's routing row, with a SQL token minted per use | the API and, through it, group search |

The three kinds never share a database: the control DB holds identity, groups, jobs and caches and no memories; a tenant DB holds one user's memories and no group state; the relay holds push registrations and no message content. Names fit Turso's 64 character limit and cannot collide with `t-<32 hex>` tenant names.

Why one group per environment: the API's group token (`TURSO_GROUP_API_TOKEN`) can mint tokens for every database in its group, including the control and relay databases. The API already holds the control token and the relay's signing key, so a second group in the same environment would not shrink what a stolen API credential reaches. Staging's token cannot reach production's databases, because they are in another group. A group made for an environment must allow another group on the plan; the free plan's limit is the owner's to check. If an environment moves to another organization or group, nothing made for the old one is reused: the deploy CLI removes the saved group token and database credentials, asks for a new `TURSO_GROUP_API_TOKEN` and makes the databases in the new group.

## Tokens (names only)

| Token | Scope | Made by | Lives in |
| --- | --- | --- | --- |
| `TURSO_GROUP_API_TOKEN` | Platform API token on the group with `db:create`, `db:delete`, `db:configure`, `db:mint-token`, `db:rotate-creds` and `read` | the owner, in the Turso dashboard | the API app's Fly secrets |
| `CONTROL_DB_AUTH_TOKEN` | SQL token for the control DB only: `turso db tokens create telephone-computer-control` | the owner, with the CLI | the API app's Fly secrets |
| `REGISTRATION_DB_AUTH_TOKEN` | SQL token for the registration DB only: `turso db tokens create telephone-computer-relay` | the owner, with the CLI | the relay app's Fly secrets |
| tenant SQL tokens | one database, minted by the API for 15 minutes (`TURSO_SQL_TOKEN_TTL_MINUTES`), read or write by the caller's access | the API, through the Platform API | memory only, never stored |

The sprint token supplied under C70 should be replaced before production, not reused. `turso db tokens create` makes a non-expiring token by default; pass `--expiration` if the owner wants rotation on a schedule. Rotation is `turso db tokens invalidate <database>`, which invalidates every token of that database, followed by setting the new secret and restarting the app. The group token is rotated in the dashboard.

## Provisioning and migrations

- **Control DB.** The API's `release_command` runs `packages/server/api/src/migrate.ts` on a temporary machine before machines update, so a deploy that cannot migrate fails before it serves. Migrations only move forward.
- **Registration store.** Each relay replica migrates it at start-up under Kysely's migration lock, so two machines starting together are safe.
- **Tenant DBs.** The first sign-in enqueues `provision_tenant`. It checks the group for `t-<id>`, creates it through `POST /v1/organizations/<org>/databases` with the group, records the routing row (name, hostname, database id) in the control DB in the same step as its receipt, and migrates the new database to the current schema version. A crash at any point resumes from the receipt instead of creating a second database. When a deploy raises the code's tenant schema version, the API's fleet migrator upgrades the existing tenants with bounded concurrency, about 1% first, and stops if a canary fails.
- **Erasure.** Account deletion destroys the tenant database through the same platform client.

## Region and latency

Decided (C141): both environments run in Fly's `nrt` (Tokyo), beside the Turso groups in `aws-ap-northeast-1`. Turso's documented locations do not include Singapore: the Platform API's location list shows Tokyo (`aws-ap-northeast-1`) and Mumbai (`aws-ap-south-1`) in Asia-Pacific (read 2026-10-17, <https://docs.turso.tech/api-reference/locations/list.md>). With the apps in `sin`, each database round trip would have crossed Singapore to Tokyo, and the ingest cost model found a window makes about 10 database round trips in sequence, which at a hosted 170 ms median would add about 1.7 s to a window (`docs/research/2026-10-14T12-21-23.ingest-cost-model.md`). In `nrt` that hop is gone and one location serves the whole project.

`primary_region = "nrt"` is in the three files of [fly/](fly/) and [staging/](staging/). `fly deploy` updates machines where they are, so an app that already runs in another region is moved by the deploy CLI's `move-region` step: it starts the same number of machines in `nrt` as copies, waits until they pass their checks, then destroys the old ones ([staging/README.md](staging/README.md), "Moving an environment").

Run `turso db locations` before creating a group: the live list is the authority.

## Plan and cost

Prices read from <https://turso.tech/pricing> on 2026-10-17:

| Plan | Per month | Databases | Storage | Rows read | Rows written | Point-in-time restore |
| --- | --- | --- | --- | --- | --- | --- |
| Free | $0 | 100 | 5 GB | 500 million | 10 million | 1 day |
| Developer | $4.99 | unlimited | 9 GB (+$0.75/GB) | 2.5 billion (+$1/billion) | 25 million (+$1/million) | 10 days |
| Scaler | $24.92 | unlimited | 24 GB (+$0.50/GB) | 100 billion (+$0.80/billion) | 100 million (+$0.80/million) | 30 days |

- **Free** holds the control DB, the registration store and 98 tenants, so it fits a private pilot and nothing larger. Its row-read allowance is the other limit: each API replica made about 10 control-DB calls a second with no ingest load (about 26 million a month per replica) and the rows read per call were not measured. If each call reads 10 rows, two replicas alone use the whole 500 million. Measure `fly logs` and the Turso usage page in the first week before relying on Free. A query past a limit fails as `BLOCKED` rather than billing (<https://docs.turso.tech/help/usage-and-billing.md>); the code has no allowance check (C80).
- **Developer** at $4.99 removes the database count and the row-read pressure for a pilot and is the plan this estimate assumes. Choosing it is spending, so it is the owner's decision (C70/C71).
- Storage grows with memories: about 3.5 to 8.8 MB per 1,000 messages imported (the ingest cost model), so 9 GB holds roughly a million messages.
