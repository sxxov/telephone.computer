# Secrets and configuration manifest

The manifest is code, not a table in this file: [`scripts/secrets-manifest/`](../scripts/secrets-manifest/index.ts), with one file per app ([`api.ts`](../scripts/secrets-manifest/api.ts), [`relay.ts`](../scripts/secrets-manifest/relay.ts), [`ingest-worker.ts`](../scripts/secrets-manifest/ingest-worker.ts)). It lists every environment key each server app reads, where its production value comes from and who supplies it. No values are recorded there, ever. The staging deploy script reads it to know which Fly secrets an app needs before it sets any.

`tests/deploy/secrets-manifest.unit.test.ts` checks the manifest against the code: each app's rows are exactly the keys of that app's ArkType `Env` schema (`packages/server/<app>/src/env.ts`), the keys of an app's Fly config are exactly its `toml` rows, no `toml` or `default` key is secret, and each app's `Env` schema accepts the Fly config plus placeholder values for its required secrets. To add a key, add it to the `Env` schema, to the app's file in the manifest and to `.env.example`; the tests fail until they agree. The runbook is [README.md](README.md). Local and CI values live in `.env.example`.

## Columns

- **where**: how the value reaches the app.
  - `toml`: the `[env]` table of the app's file in `deploy/fly/`. Tracked, so never a secret.
  - `fly-secret`: `fly secrets set` or `fly secrets import` on the app. Required in production.
  - `fly-secret-optional`: the same, but the app starts without it and the feature stays off.
  - `machine-manager`: the API's machine manager sets it on each worker machine for one job. It is never a Fly secret.
  - `image`: the Dockerfile target sets it.
  - `default`: production leaves it unset and the code default applies.
  - `local-only`: used by the local and CI pools only. Never set on Fly.
- **secret**: `true` means a leak lets someone act as the app or read data. These values never appear in a tracked file, a log, a chat or a command line that the shell records; `fly secrets import` reads them from stdin.
- **source**: who supplies the value. `owner` is a decision or an account only the owner has. `generated` is created by the staging script (`scripts/deploy/backend/secrets.ts`). `derived` follows from other configuration. `turso` and `fly` are issued by that provider.

Fly rejects names that start with `FLY_` in `[env]`, so the Fly keys are `fly-secret` even where the value is not sensitive.

The ingest worker app has no Fly secrets and no standing machines. The API's machine manager sets its keys on the worker machine it assigns, from its own configuration, and the worker refuses to start if it also holds an API credential (`loadWorkerEnv`).
