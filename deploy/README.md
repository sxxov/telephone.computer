# Fly.io deployment runbook

**The usual way is `npm run deploy`** (C140): an interactive CLI that runs every step below for staging or production, asks for the names and keys, and builds the apps. Every question also has a flag, so it can run with nobody at the keyboard: `npm run deploy -- --help`, and [checklist.md](checklist.md) ("Run without questions"). What it cannot do for you, in order, is [checklist.md](checklist.md). This runbook stays the manual reference behind it.

How to take the stack from an empty Fly organization to a running API, notification relay and worker pool. Prepared for C129. Production spending is approved (C141); staging has run under C133. Every step below runs with the owner's own Fly and Turso logins, and an agent never logs in for them. Anything marked **unverified** has not been seen working on Fly and is a first-run check.

| File | What it is |
| --- | --- |
| [fly/api.fly.toml](fly/api.fly.toml) | API: 2 machines, region `nrt`, health check, migration release command |
| [fly/notification-relay.fly.toml](fly/notification-relay.fly.toml) | Notification relay: 2 machines, region `nrt`, health check |
| [fly/ingest-worker.fly.toml](fly/ingest-worker.fly.toml) | Worker image build config; the machines are made by the API, never deployed |
| [secrets.md](secrets.md) | Points to the secrets manifest: every environment key of each app, where it is set and who supplies it |
| [turso.md](turso.md) | The Turso databases, tokens, region and plan |
| [../.github/workflows/deploy.yml](../.github/workflows/deploy.yml) | Manual build-and-deploy workflow (not pushed) |
| [staging/README.md](staging/README.md) | The staging environment (C133): generated configs, `scripts/deploy-staging.ts`, cost and rollback |
| [checklist.md](checklist.md) | The owner's step-by-step list around `npm run deploy` (`scripts/deploy.ts`), including iPhones with a free Apple account (SideStore) |

`tests/deploy/` checks that the Fly files, the manifest and the Env schemas agree, so edit them together.

## How the pieces map onto Fly

Three Fly apps in one organization, so they share its private network (`<app>.internal`) and `fly-replay` can cross between them:

| Fly app | Runs | Machines | Reached by |
| --- | --- | --- | --- |
| `telephone-computer-api` | the `api` image target | 2 standing | the app and devices over HTTPS; workers over 6PN on the private port |
| `telephone-computer-relay` | the `notification-relay` image target | 2 standing | sources (WhatsApp) over HTTPS at `/push/<token>`, the app for registrations, the API over 6PN |
| `telephone-computer-workers` | the `ingest-worker` image target | none standing; at most `MAX_WORKER_MACHINES` (8) | only through the API |

The existing scheduler maps onto the worker app like this (`packages/server/api/src/schedulers/machine-actions.ts`, `adapters/fly-machines.ts`, `adapters/fly-replay.ts`, `limits.ts`):

1. The API's machine manager is the only caller of the Machines API. It uses `FLY_API_TOKEN` (a deploy token scoped to the worker app) against `FLY_WORKER_APP`, and the image `WORKER_IMAGE` pinned by digest.
2. For a job it creates a stopped machine, or updates an `idle` or `dirty` one. The update carries the whole machine config, so the machine reboots with fresh memory and a fresh root filesystem: restart policy `no`, `persist_rootfs: never`, no volumes, the guest `shared-cpu-1x` with 1024 MB, port 8080 behind an http service, and the job's environment (`JOB_ID`, `JOB_CAPABILITY`, `API_PRIVATE_URL`, `PORT`, `LLM_BASE_URL`, `LLM_API_KEY`). No machine hosts a second job before it is recreated (C96, C103).
3. The device opens its job stream at the API; the API answers `fly-replay: app=telephone-computer-workers;instance=<machine id>` and the Fly proxy replays the upgrade to that machine.
4. Idle machines are destroyed after `WORKER_IDLE_TTL_MS` (15 minutes), so an idle pool costs almost nothing. `ingest-worker.fly.toml` therefore only builds the image; running `fly deploy` on it without `--build-only` would create a standing machine with no job.

The Machines API `create` call sends no `region`, so Fly places a new worker machine in the region of the machine that made the call, which is `nrt` where the API machines run. **Unverified.** If the first run shows another region (`fly machine list --app telephone-computer-workers`), the fix is a `region` field on the create body, which is a code change.

## 0. Preconditions

- Production spending is approved (C141); the cost estimate is at the end.
- A Fly organization with a payment method. New organizations get a trial of 2 machine hours or 7 days, after which machines need one.
- A Turso plan chosen (see [turso.md](turso.md): Free fits a pilot of 98 tenants if the row reads fit, Developer is $4.99 a month).
- Tools on the owner's Mac: `fly` 0.4.108 or later (`fly version`), `turso` 1.0.11 or later, OpenSSL 3, `jq`, and Docker only for step 5's digest lookup (images build on Fly's remote builder).
- The owner logs in: `fly auth login`, `turso auth login`.
- Secret files go under `.secrets/production/`, which Git ignores. Nothing below prints a secret into a tracked file.

## 1. Decide the inputs

| Input | Default in the files | Change it by |
| --- | --- | --- |
| Fly organization | `<org>` below | passing `--org` |
| App names | `telephone-computer-api`, `-relay`, `-workers` (app names are global, so a name may be taken) | editing the `app` line of each file and every `.internal` URL, `AUTH_BASE_URL`, `PUBLIC_ORIGIN`, `FLY_WORKER_APP` and `WORKER_IMAGE` that names it; `bun --no-env-file test tests/deploy` then checks the rest |
| Region | `nrt` (Tokyo, beside Turso; C141) | `primary_region` in the three files; see the region note in [turso.md](turso.md). `fly deploy` does not move machines already running elsewhere: the deploy CLI's `move-region` step does ([staging/README.md](staging/README.md)) |
| Public hostnames | `telephone-computer-api.fly.dev` and `telephone-computer-relay.fly.dev` | `AUTH_BASE_URL` and `PUBLIC_ORIGIN`, then `fly certs add <host> --app <app>` and the DNS records it prints. Moving the API's origin later signs users out |
| Keys and accounts | none | the owner supplies: `OPENAI_API_KEY` and the restricted `WORKER_LLM_API_KEY`, the Firebase service account (C110), and later Apple and Google client ids and the APNs key (C112) |

## 2. Create the apps

```sh
fly apps create telephone-computer-api --org <org>
fly apps create telephone-computer-relay --org <org>
fly apps create telephone-computer-workers --org <org>
```

An app that exists has no machines and costs nothing until the first deploy.

## 3. Create the Turso databases and tokens

```sh
turso db locations                                  # the live list; aws-ap-northeast-1 is Tokyo
turso group create production --location aws-ap-northeast-1   # once, in the organization telephone-computer (turso org switch telephone-computer)
turso group show production
turso db create telephone-computer-control --group production --wait
turso db create telephone-computer-relay --group production --wait
turso db show telephone-computer-control --url      # CONTROL_DB_URL
turso db show telephone-computer-relay --url        # REGISTRATION_DB_URL
turso db tokens create telephone-computer-control   # CONTROL_DB_AUTH_TOKEN
turso db tokens create telephone-computer-relay     # REGISTRATION_DB_AUTH_TOKEN
```

In the Turso dashboard, create the group-scoped Platform API token with the six permissions in [turso.md](turso.md); it is `TURSO_GROUP_API_TOKEN`. Turn on concurrent writes for the new databases if the dashboard shows it off (C109). The tenant databases are created later by the API.

## 4. Write the secret files

Use `umask 077` and never paste a secret on a command line. Start each file with the generated values, then add the owner-supplied ones in an editor. [The secrets manifest](../scripts/secrets-manifest/index.ts) (one file per app) lists the keys, and [secrets.md](secrets.md) explains its columns: every `fly-secret` row of a section belongs in that app's file, and the `fly-secret-optional` rows when the feature is wanted.

```sh
umask 077
mkdir -p .secrets/production
openssl genpkey -algorithm ed25519 -out .secrets/production/push-key.pem
{
  echo "AUTH_SECRET=$(openssl rand -base64 48)"
  echo "JOB_CAPABILITY_SECRET=$(openssl rand -hex 32)"
  echo "PUSH_CAPABILITY_SIGNING_KEY=$(openssl pkey -in .secrets/production/push-key.pem -outform DER | openssl base64 -A)"
} >> .secrets/production/api.env
echo "PUSH_CAPABILITY_PUBLIC_KEY=$(openssl pkey -in .secrets/production/push-key.pem -pubout -outform DER | openssl base64 -A)" >> .secrets/production/relay.env
```

Add to `api.env`: `CONTROL_DB_URL`, `CONTROL_DB_AUTH_TOKEN`, `OPENAI_API_KEY`, `TURSO_ORGANIZATION`, `TURSO_GROUP`, `TURSO_GROUP_API_TOKEN`, `FLY_WORKER_APP=telephone-computer-workers`, `WORKER_LLM_API_KEY`; steps 5 and 6 add `WORKER_IMAGE` and `FLY_API_TOKEN`. Add to `relay.env`: `REGISTRATION_DB_URL`, `REGISTRATION_DB_AUTH_TOKEN`, and `FCM_SERVICE_ACCOUNT` as one line (`jq -c . service-account.json`). Check names without printing values:

```sh
cut -d= -f1 .secrets/production/api.env | sort
cut -d= -f1 .secrets/production/relay.env | sort
```

Keep `push-key.pem` outside Git; losing it means issuing a new pair and restarting both apps.

## 5. Build and pin the worker image

```sh
label="w-$(git rev-parse --short=12 HEAD)"
fly deploy --config deploy/fly/ingest-worker.fly.toml --build-only --push --image-label "$label"
fly auth docker
docker buildx imagetools inspect "registry.fly.io/telephone-computer-workers:$label" --format '{{json .Manifest}}' | jq -r .digest
```

Run it from the repository root. The last line prints `sha256:<digest>`; add `WORKER_IMAGE=registry.fly.io/telephone-computer-workers@sha256:<digest>` to `.secrets/production/api.env`. The API refuses any image that is not pinned by digest.

## 6. Make the Machines API token

```sh
fly tokens create deploy --app telephone-computer-workers --name api-machine-manager --expiry 8760h
```

Add the printed token to `api.env` as `FLY_API_TOKEN=<token>`. It can manage only the worker app, and a year is the longest rotation interval this runbook allows (step 14 rotates it).

## 7. Set the secrets

```sh
fly secrets import --stage --app telephone-computer-api < .secrets/production/api.env
fly secrets import --stage --app telephone-computer-relay < .secrets/production/relay.env
fly secrets list --app telephone-computer-api       # names and value digests only
fly secrets list --app telephone-computer-relay
```

`--stage` stores them for the first deploy. The migration release command and the machines both read them, so the control database URL and token and the full `fly-secret` set must be present before step 9.

## 8. Public addresses

```sh
fly ips list --app telephone-computer-api
fly ips allocate-v4 --shared --app telephone-computer-api     # only if the list lacks one; free
fly ips allocate-v6 --app telephone-computer-api              # only if the list lacks one; free
```

Repeat for `telephone-computer-relay`. A dedicated IPv4 costs $2 a month and nothing here needs one. The worker app gets no address; the first worker round trip in step 11 checks that `fly-replay` reaches it (**unverified**; a shared IPv4 on the worker app is free if it does not).

## 9. First deploy: API

```sh
fly deploy --config deploy/fly/api.fly.toml
fly scale count 2 --app telephone-computer-api --yes
fly status --app telephone-computer-api
```

Run from the repository root. The release command migrates the control database on a temporary machine first; `fly logs --app telephone-computer-api` shows `db.migration_succeeded` with the migration count, and a failed migration stops the deploy before any machine changes. `fly status` should list two started machines, both passing the `/health` check.

## 10. First deploy: relay

```sh
fly deploy --config deploy/fly/notification-relay.fly.toml
fly scale count 2 --app telephone-computer-relay --yes
fly status --app telephone-computer-relay
```

The relay migrates its registration database at start-up, so the logs show no release step. The relay needs the API's public key from step 4 and no API credential.

## 11. Smoke checks

Replace the hosts if the files name other origins.

1. API up: `curl -fsS https://telephone-computer-api.fly.dev/health` prints `{"kind":"healthy"}`. `curl -s -o /dev/null -w '%{http_code}\n' https://telephone-computer-api.fly.dev/v2/chats` prints `426`: without the app-version header the API answers `upgrade_required`, which also shows `MIN_APP_VERSION` is in effect.
2. API ready and its private listener: in one terminal run `fly proxy 18081:8081 --app telephone-computer-api`; in another, `curl -fsS localhost:18081/ready` answers healthy (it pings the control database) and `curl -fsS localhost:18081/metrics` lists the job and queue metrics.
3. Relay up and ready: `curl -fsS https://telephone-computer-relay.fly.dev/health`, then `fly proxy 18082:8081 --app telephone-computer-relay` and `curl -fsS localhost:18082/ready`.
4. Both apps are in `nrt`, and each has two machines: `fly machine list --app <app>`.
5. Tenant provisioning: sign in from a phone build whose `EXPO_PUBLIC_CONTROL_URL` is the API origin and whose `EXPO_PUBLIC_RELAY_URL` is the relay origin. `turso db list --group production` then shows a `t-<id>` database beside the two named ones, and `fly logs` shows `tenant.provision_checkpoint`.
6. Worker round trip: link a chat so a window job runs. `fly machine list --app telephone-computer-workers` shows one machine start for the job and then `stopped`; its logs hold no message content. The device's job stream upgrade must succeed, which proves the `fly-replay` to the worker app (**unverified**). Check the machine's region and image digest against `WORKER_IMAGE`.
7. Push: register a device with the relay and trigger a doorbell; Android receives it with FCM, and iOS answers `platform_unavailable` until the Apple credentials exist (C112).
8. Errors reach Sentry only as scrubbed events (C111).

Record the evidence type for each check (staging, production, physical device), never one standing in for another.

## 12. Deploy workflow

[../.github/workflows/deploy.yml](../.github/workflows/deploy.yml) repeats steps 5, 9 and 10 on a manual dispatch, once the first deploy has worked by hand. It needs a repository secret `FLY_API_TOKEN`, an organization deploy token (`fly tokens create org --org <org> --name github-deploy --expiry 2160h`), and a GitHub environment named `production` with required reviewers so that nobody deploys by accident. It is not pushed: publication is not authorized.

## 13. Scaling

- **API or relay machines:** `fly scale count <n> --app <app>`; raise `min_machines_running` in the file with it. A larger machine is `fly scale vm shared-cpu-1x --vm-memory 1024 --app <app>`, and the file's `[[vm]]` changes with it.
- **Request concurrency:** the `[http_service.concurrency]` limits in each file (a rationale is in the comments); revisit after a measured run on Fly.
- **Worker pool:** `MAX_WORKER_MACHINES` and `WORKER_GUEST` in `packages/server/api/src/limits.ts`. A change is a code change and a deploy; queued jobs wait, with a visible position, when the pool is full.
- **Databases:** Turso plan and group, in [turso.md](turso.md).
- **New worker image:** repeat step 5 for the new commit, then `fly secrets set --stage --app telephone-computer-api "WORKER_IMAGE=registry.fly.io/telephone-computer-workers@sha256:<digest>"` and `fly deploy --config deploy/fly/api.fly.toml`. Each pooled machine takes the new image at its next recreate, which is its next job.

## 14. Rotation

- **Machines token:** make a new one as in step 6, set `FLY_API_TOKEN` with `fly secrets set --app telephone-computer-api`, then `fly tokens list` and `fly tokens revoke <id>` for the old one.
- **Database tokens:** `turso db tokens invalidate <database>`, create a new token, set the secret and let the app restart. The group token is replaced in the dashboard.
- **`AUTH_SECRET`:** signs every user out. **`JOB_CAPABILITY_SECRET`:** invalidates in-flight job capabilities; do it between jobs.
- **Push key pair:** new pair, set both apps' secrets in the same window; registrations made with old capabilities are re-issued by the app.

## 15. Rollback

- **Code of the API or relay:** `fly releases --app <app> --image` lists each release's image. Redeploy an earlier one with `fly deploy --config deploy/fly/<file> --image <ref>`. The API's release command runs again, and Kysely's migrator refuses code that lacks a migration the database already has, so the deploy stops if the bad release added one.
- **A release that added a migration:** fix forward. Migrations only add, so the earlier image usually still runs against the newer schema. Only if that holds, and only in an emergency, `fly machine update <id> --image <ref> --yes` per machine skips the release command; check the migration list in `packages/server/common/control-db/migrate.ts` first.
- **Worker image:** set `WORKER_IMAGE` to the earlier digest (`fly secrets set --stage`, then `fly deploy --config deploy/fly/api.fly.toml`). Pooled machines return to it at their next recreate.
- **A secret:** `fly secrets set` the earlier value, or `fly secrets unset <NAME>` for an optional one.
- **Everything:** stop traffic first with `fly scale count 0 --app <app> --yes`, which also stops the machine manager from assigning machines.

## 16. Teardown

Deleting the databases deletes users' memories; the owner decides, never an agent.

```sh
fly scale count 0 --app telephone-computer-api --yes
fly scale count 0 --app telephone-computer-relay --yes
fly machine list --app telephone-computer-workers -q      # destroy each: fly machine destroy <id> --force
fly apps destroy telephone-computer-api telephone-computer-relay telephone-computer-workers --yes
turso db list --group production                           # then: turso db destroy <name> --yes, for each
fly tokens list                                           # revoke the tokens made here
```

Revoke the Turso Platform token in the dashboard and remove `.secrets/production/`. Fly bills per second, so a stopped or destroyed app stops costing at once; a stopped machine still pays $0.15 a month per GB of its root filesystem.

## Monthly cost estimate at minimal scale

Prices read on 2026-10-17 from [Fly pricing](https://docs.fly.io/about/pricing/) and [Turso pricing](https://turso.tech/pricing); they change, so read them again before spending. The Fly page's table is interactive, so the figures below are the page's formula for `shared-cpu-1x` in Singapore (`sin`) over 30 days (the $8.50 for 1 GB matches the figure in `docs/research/2026-10-14T12-21-23.ingest-cost-model.md`). The apps now run in `nrt` (C141), whose price was not read: read it with `fly platform regions` and the pricing page before the first production deploy, and take these figures as an estimate.

| Item | Basis | Per month |
| --- | --- | --- |
| API | 2 × `shared-cpu-1x`, 512 MB (`sin` price) | $9.38 |
| Notification relay | 2 × `shared-cpu-1x`, 512 MB (`sin` price; 256 MB would be $5.56) | $9.38 |
| Worker machines, idle | none standing; up to 8 stopped machines at 1 GB of root filesystem would be $1.20, but idle machines are destroyed after 15 minutes | $0 to $1.20 |
| Worker machines, running | about 540 machine-seconds per 1,000 messages at $8.50 per 1 GB machine-month | $0.002 per 1,000 messages |
| IP addresses and certificates | shared IPv4, IPv6 and the first 10 certificates are free | $0 |
| Outbound traffic | $0.04 per GB in Asia-Pacific; pushes and replies are a few KB | under $1 |
| **Fly total** | | **about $19 to $21** |
| Turso | Free for a pilot of up to 98 tenants if row reads fit; Developer otherwise | $0 or $4.99 |
| **Infrastructure total** | | **about $19 to $26** |

Not infrastructure, and not in the total: OpenAI usage is about $0.05 per 1,000 messages imported (once) from the ingest cost model, and Sentry stays on its free tier (C111). The estimate has these uncertainties: the relay's memory is unmeasured; the Fly machine start and image pull overhead is unmeasured (`docs/research/2026-10-14T12-21-23.ingest-cost-model.md`); and the control database's row reads under 2 replicas are unmeasured, which decides whether Turso Free is enough.

## Not verified, to check on the first run

- `fly-replay` from the API reaches a machine in the worker app without a public address for it.
- The Machines API places worker machines in `nrt` without a `region` field.
- `docker buildx imagetools inspect` returns the digest of an image pushed with `--build-only --push` from an app that has no machines.
- Fly applies `[http_service.concurrency]` as the files assume, and a `/ready` check on the private listener would work as a Fly health check; today only `/health` is checked by Fly.
- The pinned `flyctl` in the workflow (0.4.108) and the action version exist when the workflow first runs.
