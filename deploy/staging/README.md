# Staging on Fly.io and Turso

> **Retired on 2026-12-13 (V5-02).** The Fly apps and Turso databases below are destroyed and their data deleted. This page records how v2 staging was built; v3 staging is `server/fly.toml`.

The stable staging environment the owner authorized in C133: the same three apps as [production](../README.md), under their own names, in the same region (`nrt`, Tokyo, C141), with their own Turso databases. Production spending is approved (C141) and has its own group. `scripts/deploy-staging.ts` does the work in named, rerunnable steps; it was written for P4-02 and is run by the orchestrator with the owner's own `fly` and `turso` logins on this Mac. Its steps live in `scripts/deploy/backend/`, which `npm run deploy` ([../checklist.md](../checklist.md)) also runs for production and for names the owner chooses; every deploy renders its Fly configs from `deploy/fly/` into the checkout (`deploy/rendered/`), and for staging that render equals the committed files here.

| What | Name |
| --- | --- |
| Fly apps | `telephone-computer-staging-relay`, `telephone-computer-staging-workers`, `telephone-computer-staging-api` |
| Turso databases (organization `telephone-computer`, group `staging`, Tokyo) | `telephone-computer-staging-relay`, `telephone-computer-staging-control`, and the API's `t-<tenant>` tenant databases later |
| Public origins | `https://telephone-computer-staging-relay.fly.dev`, `https://telephone-computer-staging-api.fly.dev` |
| Fly configs | [api.fly.toml](api.fly.toml), [notification-relay.fly.toml](notification-relay.fly.toml), [ingest-worker.fly.toml](ingest-worker.fly.toml) |
| Secrets (ignored by Git, mode 0600) | `.secrets/staging/relay.env`, `.secrets/staging/api.env` |

The owner's Fly account holds other projects (a Fly app `telephone-computer`, `fly-builder-*` apps), and the Turso organization `telephone-computer` was made for this project (C141). The script refuses any app or database whose name does not start with `telephone-computer-staging-`, checks every command against that before it runs, and names its target explicitly (`--app`, a database name) in every `fly` and `turso` command. The two commands that list the account (`fly apps list --json`, `turso db list --group staging`) are only searched for the staging names.

## The configs cannot drift

The three `*.fly.toml` files here are generated from `deploy/fly/*.toml` by `bun --no-env-file scripts/deploy-staging.ts --write-configs`: the leading comment is replaced, `telephone-computer-<app>` becomes `telephone-computer-staging-<app>` (names, `.internal` URLs, `*.fly.dev` origins) and `SENTRY_ENVIRONMENT` becomes `staging`. Nothing else changes. After editing a production file, run that command and commit both. `tests/deploy/staging-configs.unit.test.ts` regenerates them and compares, and fails on any other difference.

## Before the first run

All of these only read.

```sh
fly auth whoami && turso auth whoami            # the owner's logins; the script never logs in
fly orgs list                                   # the slug to pass as --org
turso org list                                  # the slug for --turso-org (the API's secrets only)
turso group show staging                        # the group (organization telephone-computer); the script never creates one
fly config validate --config deploy/staging/notification-relay.fly.toml   # validates against Fly's API, so it needs the login
ls .secrets                                     # google-fcm-service-account-key.json must be there
bun --no-env-file scripts/deploy-staging.ts --org <org> --only relay --dry-run
```

The dry run prints every command and action, runs none, and writes nothing. It lists what might run: a real run reads the account first and skips what already exists.

## Order of steps

Run from the main checkout (it holds `.secrets/` and `.env`), at the commit to deploy. `--commit <rev>` (default `HEAD`) is built from a `git archive` of exactly that commit in a temporary directory, so a dirty working tree never reaches the build.

```sh
bun --no-env-file scripts/deploy-staging.ts --org <org> --only relay      # 1. P4-02
bun --no-env-file scripts/deploy-staging.ts --org <org> --only workers    # 2. P4-03
bun --no-env-file scripts/deploy-staging.ts --org <org> --only api --turso-org <slug>   # 3. P4-03
```

Without `--only` it runs relay, workers, api in that order. Each step prints what it will do first, stops the run on its first failure, and is safe to run again.

| Step | Does | Skips when |
| --- | --- | --- |
| `relay/create-app` | `fly apps create` | the app is in `fly apps list` |
| `relay/create-database` | `turso db create ... --group staging --wait`, then the URL and one token into `relay.env` | the group lists the database; the file holds the URL and the token that Turso still reports for it (a URL saved for another organization or group is replaced, with its token) |
| `secrets/generate` | the manifest's `generated` secrets into `api.env` and `relay.env`: `AUTH_SECRET`, `JOB_CAPABILITY_SECRET`, the push key pair (the relay holds the public half) | a key is already in its file; a public key that does not pair with the signing key is refused |
| `relay/firebase-key` | the Firebase service account from `.secrets/` into `relay.env` as one line | the file holds it |
| `relay/set-secrets` | requires every `fly-secret` key of the manifest, then `fly secrets import --stage` with the file on standard input | never; it is cheap and sets the same values |
| `relay/addresses` | a shared IPv4 and an IPv6 address (`fly deploy` runs with `--no-public-ips`, so a dedicated IPv4 at US$2 a month cannot be allocated) | the app has them |
| `checkout` | `git archive` of the commit into a temporary directory | never |
| `relay/deploy` | `fly deploy --config deploy/staging/notification-relay.fly.toml --remote-only`, image labelled `stg-<commit>` | never |
| `relay/move-region` | `fly machine list`; for machines outside `nrt`: `fly machine clone <id> --region nrt`, wait until the copies are started with their checks passing, then `fly machine destroy <id> --force` for each old one | every machine is already in `nrt` |
| `relay/scale` | `fly scale count 2` | never (a no-op at 2) |
| `relay/check` | `fly machine list`: two machines, started, in `nrt`, every check passing; `GET /health` on the public origin from this Mac; a registration round trip | never |

The registration round trip mints a push capability with the API's staging signing key (the relay holds the public key), `POST`s an FCM registration to `https://telephone-computer-staging-relay.fly.dev/v2/registrations`, requires the endpoint on the relay's public origin, and revokes it with its manage token. It proves the public origin works from outside Fly, the key pair agrees and the relay accepted the FCM service account; it does not reach FCM.

`workers/*` and `api/*` follow the same shape and belong to P4-03: the worker image is built on Fly's remote builder without creating a machine (a rerun at the same commit finds the tag `w-<commit>` already in the registry and skips the build) and pinned by digest read from Fly's registry over HTTPS (a `HEAD https://registry.fly.io/v2/<app>/manifests/<tag>`, answered in `Docker-Content-Digest`; no Docker daemon is needed; the registry serves a manifest pushed seconds earlier a little late, so a 404 is retried 5 times over about 30 s, and any other status fails at once), authorized with the owner's own Fly token from `fly auth token`, which the script holds in memory and sends only in a request header to a fly.io host, never printing, logging or writing it; the deploy token for the worker app only is made once as `FLY_API_TOKEN`; the API takes the owner's OpenAI key from `.env` for both `OPENAI_API_KEY` and `WORKER_LLM_API_KEY` (C133). The group-scoped Turso Platform token (`TURSO_GROUP_API_TOKEN`, the six permissions in [../turso.md](../turso.md)) is made in the Turso dashboard by the owner and put in `.secrets/staging/api.env`; `api/set-secrets` stops and names it until it is there.

## The app against staging (P4-04)

The owner APK is built against the public staging origins instead of `adb reverse`, with Google sign-in and pilot grants on (the stores have no products yet). Run both commands from the main checkout, which holds `.env` and `.secrets/`. Nothing here prints a secret.

```sh
# Build (arm64 Release, real connector). --print-config checks the arguments and inputs and prints the resolved
# EXPO_PUBLIC_CONTROL_URL, EXPO_PUBLIC_RELAY_URL and EXPO_PUBLIC_PILOT_GRANTS, then stops before any build step.
scripts/build-owner-apk.sh --env-file .env --secrets-dir .secrets --out ~/telephone-staging.apk \
  --control-url https://telephone-computer-staging-api.fly.dev \
  --relay-url https://telephone-computer-staging-relay.fly.dev    # add --print-config for the dry check

# Install, sign in with Google once (that creates the user), then give that person a pilot grant in the staging
# control database. The grant prints one JSON line (user id, how many grants are unused), never the email, the
# database address or its token.
bun --no-env-file scripts/grant-pilot.ts --remote-env .secrets/staging/api.env --email <the signed-in Google address>
```

`--control-url` and `--relay-url` default to the loopback origins of the local owner run, so a build without them is unchanged. A value must be `https://<host>[:port]`, or `http` on `localhost` or `127.0.0.1` only, with no path, query or credentials, as the app itself requires; the script refuses anything else before it builds. `--remote-env` reads `CONTROL_DB_URL` and `CONTROL_DB_AUTH_TOKEN` from the file and opens the database with the API's own control-DB client; `--root <stack root>` is still the local owner run's file. Both take `--user-id <id>` instead of `--email`, and `--count <1-10>`. A grant carries a plan (`--plan personal|team|company`, or `--plan enterprise --seats <n> --messages <n>`), and `--group-id <id> --plan <plan>` changes an existing Space's plan and terms in place instead of adding a grant ([../stores.md](../stores.md), section 7).

## The plan bypass for testing Space creation (C150)

Staging, and only staging, lets listed testers create a paid Space without a store purchase. The server never sees a phone number (sign-in is Apple or Google, and the chat account's number stays on the phone), so a staging build sends the linked WhatsApp number to `POST /v2/billing/plan-bypass` before it buys or creates a Space. If the number is on the allowlist the API makes one unused operator grant of that number's plan, and the Space is created from it exactly as from `scripts/grant-pilot.ts`; any other number gets `none` and buys as usual. Each Space a tester makes asks again, so a number can create as many Spaces as testing needs, one grant at a time.

- **The list** is the Fly secret `STAGING_PLAN_BYPASS_PHONES` on the staging API only: `+<E.164>[=<plan>]` entries separated by commas, the plan `personal`, `team` or `company` (`company` when none is named), for example `+6591234567=team,+14155550100`. It is optional and never in a tracked file. The API **refuses to start** (`env_invalid`) with it set unless `SENTRY_ENVIRONMENT` is `staging`, which only this directory's `api.fly.toml` sets, and builds the bypass only for staging a second time where it is used, so production cannot run it.
- **The app** asks only when built with `EXPO_PUBLIC_STAGING_PLAN_BYPASS=1`, which `npm run deploy` derives for a staging profile and never for production. Other builds never read the profile or send the number.
- **Set it** (names only; the value is the owner's testers' numbers, never printed or committed), then deploy the commit that has the route:

  ```sh
  fly secrets set --stage --app telephone-computer-staging-api 'STAGING_PLAN_BYPASS_PHONES=<+E164[=plan],...>'
  bun --no-env-file scripts/deploy-staging.ts --org <org> --only api --turso-org <slug> --commit <rev>
  ```

- **Change or remove it:** run the same `fly secrets set --stage` with the new list, or `fly secrets unset STAGING_PLAN_BYPASS_PHONES --stage --app telephone-computer-staging-api`, then redeploy the API.

## Secrets

- Values live only in `.secrets/staging/*.env` (directory 0700, files 0600) and are never printed or put on a command line. Every step prints key names. A failed command's error text has every known secret value replaced by `***`.
- Check names without values: `cut -d= -f1 .secrets/staging/relay.env | sort`. Check what Fly holds: `fly secrets list --app telephone-computer-staging-relay` (names and digests).
- flyctl's importer strips one pair of quotes around a value, cuts an unquoted value at an inline `#` and reads one line at a time, so the script refuses a value that is empty, quoted, padded, multi-line or contains `#`, naming the key.
- Losing `.secrets/staging/api.env` loses the push signing key: generate a new pair by deleting `PUSH_CAPABILITY_SIGNING_KEY` there and `PUSH_CAPABILITY_PUBLIC_KEY` in `relay.env`, then rerun both apps.

## Reading the monthly cost

The `fly` CLI (0.4.118) has no billing command. Read it in the dashboard: `fly dashboard`, or `https://fly.io/dashboard/<org>/billing`, the current month's usage by app, filtered to the three staging apps. Cross-check with `fly machine list --app <app> --json` (machine count, size) against the prices in [../README.md](../README.md). The estimate in C133 is US$19 to 26 a month for everything (the relay alone is 2 × `shared-cpu-1x` at 512 MB, about US$9.38); the owner watches US$30. The Turso side is the owner's Starter plan (no charge), so check that the usage page stays inside its limits. OpenAI spend is separate and uncapped for now (C133).

## Rollback

Everything below names staging apps and databases only. Never run these against `telephone-computer`, `fly-builder-*`, or another project's database.

- **Code:** rerun with an earlier commit: `bun --no-env-file scripts/deploy-staging.ts --org <org> --only relay --commit <older>`. The API's release command migrates forward only, so a bad migration is fixed forward (see [../README.md](../README.md) step 15).
- **A secret:** edit the key in `.secrets/staging/<app>.env`, then `fly secrets import --stage --app <app> < .secrets/staging/<app>.env` and redeploy; or `fly secrets unset <NAME> --app <app>` for an optional one.
- **Stop spending, keep the data:** `fly scale count 0 --app telephone-computer-staging-relay --yes` (and the API). Fly bills per second.
- **Remove the relay:**

  ```sh
  fly apps destroy telephone-computer-staging-relay --yes
  turso db destroy telephone-computer-staging-relay --yes
  ```

- **Remove the whole staging environment** (users' memories in staging are lost; the owner decides):

  ```sh
  fly machine list --app telephone-computer-staging-workers -q    # destroy each: fly machine destroy <id> --app telephone-computer-staging-workers --force
  fly apps destroy telephone-computer-staging-api telephone-computer-staging-relay telephone-computer-staging-workers --yes
  turso db list --group staging                                   # then turso db destroy <name> --yes for each t-* tenant database,
  turso db destroy telephone-computer-staging-control --yes       # which the staging API made; the group holds only staging's databases
  turso db destroy telephone-computer-staging-relay --yes
  ```

  Revoke the Turso Platform token in the dashboard, then remove `.secrets/staging/`.

## Moving an environment

`fly deploy` updates machines where they are, so changing `primary_region` moves nothing. After the deploy, `relay/move-region` and `api/move-region` list the app's machines and, for those outside the environment's region, start the same number there as copies (`fly machine clone`), wait until they are started with passing checks, and only then destroy the old ones (`fly machine destroy --force`). Every action looks at what the account holds, so a rerun after an interruption carries on, and a second run with every machine in the region only lists them. The plan summary and `--dry-run` show the commands; the worker app has no standing machines to move (its machines are made by the API, in the API's region).

Moving to another Turso organization or group (C141) reuses nothing made for the old one:

- `npm run deploy` reads the organization and group the saved answers were made for (the saved profile, and `TURSO_ORGANIZATION` and `TURSO_GROUP` in `api.env`) before it asks for the new ones. If they differ, it removes `TURSO_GROUP_API_TOKEN`, `CONTROL_DB_URL`, `CONTROL_DB_AUTH_TOKEN`, `REGISTRATION_DB_URL` and `REGISTRATION_DB_AUTH_TOKEN` from the secret files and says so (key names only). Step 5 then asks for a new group token, made in the dashboard for the new group.
- The databases steps compare the URL a file holds with the one `turso db show --url` reports, so a URL saved for another group is replaced with a new token even when the answers did not change (`scripts/deploy-staging.ts` has no such questions).
- `scripts/deploy-staging.ts` also drops a `TURSO_GROUP_API_TOKEN` recorded for another organization or group, and `api/set-secrets` then stops and names it until the new one is in `api.env`.
- Nothing is copied from the old group: the new control database starts empty, so users sign in again and get new tenant databases. The old group's databases are left for the owner to delete.

## Not verified until the first run

- `fly machine clone <id> --region <region> --app <app>` and `fly machine destroy <id> --force --app <app>` take these flags, and the clone starts and keeps the original's checks. The first move shows it; a different flag stops the step, with the old machines still running.
- A worker machine made by the Machines API without a `region` lands in the API's region (`nrt`). Check `fly machine list --app telephone-computer-staging-workers` after the first job.
- The shape of `fly apps list --json`, `fly ips list --json` and `fly machine list --json` is the documented one; a different shape stops the step with a message rather than guessing.
- `fly deploy --no-public-ips` followed by the explicit shared IPv4 and IPv6 allocation gives the app the same addresses a plain first deploy would.
- The Fly proxy answers `/health` on the new `*.fly.dev` name within the check's deadline (3 minutes, 8 attempts).
- The registry accepts the owner's token the way its challenge asks (`Basic` with user `x`, or a bearer token from a token service on fly.io, or the token as a bearer); the script follows the challenge and refuses a token service outside fly.io. A refusal stops the step with the status and the challenge scheme, not the token.
- flyctl's `secrets import` reads the one-line Firebase service account JSON unchanged. If the relay answers `platform_unavailable`, check the secret's digest in `fly secrets list`.
