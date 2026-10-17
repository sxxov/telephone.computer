import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type } from "arktype";
import { checkHealth, checkMachines, registrationRoundTrip } from "./checks";
import {
  flyAuthDocker,
  flyBuildWorkerImage,
  flyDeployToken,
  flyScale,
  imageDigest,
} from "./commands";
import { STAGING_FILES } from "./configs";
import {
  STAGING_APPS,
  STAGING_DATABASES,
  STAGING_TARGETS,
  TURSO_GROUP,
  type StagingTarget,
} from "./names";
import { parseEnvFile, readFcmServiceAccount } from "../owner-run/stack-env";
import {
  GENERATED_SECRETS,
  SECRET_FILES,
  generateSecrets,
  missingKeys,
  readSecretFile,
  secretPath,
  writeSecretEntries,
} from "./secrets";
import {
  allocateAddresses,
  checkout,
  createApp,
  createDatabase,
  deployApp,
  requireKeys,
  setSecrets,
  shown,
  storeDatabaseCredentials,
  writeEntries,
  type Deps,
  type Step,
} from "./steps";

/** Machines each standing app keeps: the `min_machines_running` of its config (tests/deploy checks they agree). */
const STANDING_MACHINES = 2;

/**
 * The keys a staging app's secret file must hold before its secrets are set: the `fly-secret` rows of
 * deploy/secrets.md for the app, plus the optional ones staging uses. tests/deploy checks the lists against it.
 */
const REQUIRED_KEYS = {
  relay: [
    "REGISTRATION_DB_URL",
    "REGISTRATION_DB_AUTH_TOKEN",
    "PUSH_CAPABILITY_PUBLIC_KEY",
    "FCM_SERVICE_ACCOUNT",
  ],
  api: [
    "CONTROL_DB_URL",
    "CONTROL_DB_AUTH_TOKEN",
    "AUTH_SECRET",
    "OPENAI_API_KEY",
    "TURSO_ORGANIZATION",
    "TURSO_GROUP",
    "TURSO_GROUP_API_TOKEN",
    "FLY_API_TOKEN",
    "FLY_WORKER_APP",
    "WORKER_IMAGE",
    "JOB_CAPABILITY_SECRET",
    "WORKER_LLM_API_KEY",
    "PUSH_CAPABILITY_SIGNING_KEY",
  ],
} as const;

/** The generated secrets as printed: `api.env: A, B; relay.env: C`. */
function generatedSummary(): string {
  return Object.entries(SECRET_FILES)
    .map(
      ([file, name]) =>
        `${name}: ${GENERATED_SECRETS.filter((secret) => secret.file === file)
          .map((secret) => secret.key)
          .join(", ")}`,
    )
    .join("; ");
}

const generate: Step = {
  name: "secrets/generate",
  summary:
    "make the generated secrets that are missing (a secret that exists is kept)",
  run: async (d) => {
    await d.x.act(
      "local",
      `generate the missing ones of ${generatedSummary()} (mode 0600, values never printed)`,
      () => generateSecrets(d.settings.secretsDir),
    );
  },
};

const checkoutStep: Step = {
  name: "checkout",
  summary: "check the commit out into a temporary directory to build from",
  run: checkout,
};

function relaySteps(): Step[] {
  const app = STAGING_APPS.relay;
  const config = STAGING_FILES.relay;
  return [
    {
      name: "relay/create-app",
      summary: `create the Fly app ${app} if it does not exist`,
      run: (d) => createApp(d, app),
    },
    {
      name: "relay/create-database",
      summary: `create ${STAGING_DATABASES.relay} in the Turso group ${TURSO_GROUP} if missing, and keep its URL and a token in relay.env`,
      run: async (d) => {
        await createDatabase(d, STAGING_DATABASES.relay);
        await storeDatabaseCredentials(d, STAGING_DATABASES.relay, "relay", {
          url: "REGISTRATION_DB_URL",
          token: "REGISTRATION_DB_AUTH_TOKEN",
        });
      },
    },
    generate,
    {
      name: "relay/firebase-key",
      summary:
        "put the Firebase service account from .secrets/ in relay.env as one line",
      run: firebaseKey,
    },
    {
      name: "relay/set-secrets",
      summary: `set the relay's Fly secrets from relay.env`,
      run: async (d) => {
        await requireKeys(
          d,
          "relay",
          REQUIRED_KEYS.relay,
          "run the earlier steps first",
        );
        await setSecrets(d, app, "relay");
      },
    },
    {
      name: "relay/addresses",
      summary:
        "allocate the shared IPv4 and the IPv6 address if the app lacks them",
      run: (d) => allocateAddresses(d, app),
    },
    checkoutStep,
    {
      name: "relay/deploy",
      summary: "build and deploy the relay from the checkout",
      run: (d) => deployApp(d, app, config),
    },
    {
      name: "relay/scale",
      summary: `make sure ${STANDING_MACHINES} machines run`,
      run: async (d) => void (await d.x.run(flyScale(app, STANDING_MACHINES))),
    },
    {
      name: "relay/check",
      summary:
        "machines healthy in sin, /health from outside Fly, a registration round trip",
      run: async (d) => {
        await checkMachines(d, app, STANDING_MACHINES);
        await checkHealth(d, app);
        await registrationRoundTrip(d, app);
      },
    },
  ];
}

async function firebaseKey(d: r<Deps>) {
  const path = secretPath(d.settings.secretsDir, "relay");
  const owner = join(
    d.settings.ownerSecretsDir,
    "google-fcm-service-account-key.json",
  );
  if (!d.x.dryRun && missingKeys(path, ["FCM_SERVICE_ACCOUNT"]).length === 0)
    return d.x.note(
      `${shown(d.settings, path)} already holds FCM_SERVICE_ACCOUNT`,
    );
  await d.x.act(
    "local",
    `read ${shown(d.settings, owner)} and write FCM_SERVICE_ACCOUNT to ${shown(d.settings, path)} as one line (mode 0600)`,
    () =>
      writeSecretEntries(path, {
        FCM_SERVICE_ACCOUNT: readFcmServiceAccount(d.settings.ownerSecretsDir),
      }),
  );
}

const Manifest = type({ digest: /^sha256:[0-9a-f]{64}$/ });
const workerLabel = (d: r<Deps>) => `w-${d.x.commit().slice(0, 12)}`;

/** The worker image's digest, as `docker buildx imagetools inspect` prints the manifest. */
function digestOf(output: string): string {
  const manifest = Manifest(JSON.parse(output) as unknown);
  if (manifest instanceof type.errors)
    throw new Error("the image manifest has no sha256 digest");
  return manifest.digest;
}

function workersSteps(): Step[] {
  const app = STAGING_APPS.workers;
  return [
    {
      name: "workers/create-app",
      summary: `create the Fly app ${app} if it does not exist (it never gets a standing machine)`,
      run: (d) => createApp(d, app),
    },
    checkoutStep,
    {
      name: "workers/build-image",
      summary:
        "build and push the worker image on Fly's remote builder, with no machine",
      run: async (d) =>
        void (await d.x.run(
          flyBuildWorkerImage(app, STAGING_FILES.workers, workerLabel(d)),
        )),
    },
    {
      name: "workers/pin-image",
      summary: "pin the pushed image by digest as WORKER_IMAGE in api.env",
      run: async (d) => {
        await d.x.run(flyAuthDocker());
        const output = await d.x.run(imageDigest(app, workerLabel(d)));
        const digest =
          output === undefined ? "sha256:<digest>" : digestOf(output);
        const image = `registry.fly.io/${app}@${digest}`;
        await writeEntries(
          d,
          "api",
          { WORKER_IMAGE: image, FLY_WORKER_APP: app },
          ["WORKER_IMAGE", "FLY_WORKER_APP"],
          true,
        );
      },
    },
    {
      name: "workers/deploy-token",
      summary:
        "make a deploy token for the worker app only, as FLY_API_TOKEN in api.env (once)",
      run: async (d) => {
        const path = secretPath(d.settings.secretsDir, "api");
        if (!d.x.dryRun && missingKeys(path, ["FLY_API_TOKEN"]).length === 0)
          return d.x.note(
            `${shown(d.settings, path)} already holds FLY_API_TOKEN`,
          );
        const token = ((await d.x.run(flyDeployToken(app))) ?? "").trim();
        await writeEntries(d, "api", { FLY_API_TOKEN: token }, [
          "FLY_API_TOKEN",
        ]);
      },
    },
  ];
}

function apiSteps(): Step[] {
  const app = STAGING_APPS.api;
  return [
    {
      name: "api/create-app",
      summary: `create the Fly app ${app} if it does not exist`,
      run: (d) => createApp(d, app),
    },
    {
      name: "api/create-database",
      summary: `create ${STAGING_DATABASES.control} in the Turso group ${TURSO_GROUP} if missing, and keep its URL and a token in api.env`,
      run: async (d) => {
        await createDatabase(d, STAGING_DATABASES.control);
        await storeDatabaseCredentials(d, STAGING_DATABASES.control, "api", {
          url: "CONTROL_DB_URL",
          token: "CONTROL_DB_AUTH_TOKEN",
        });
      },
    },
    generate,
    {
      name: "api/owner-inputs",
      summary:
        "put the OpenAI key (also the worker key, C133) and Google client ids from .env in api.env",
      run: ownerInputs,
    },
    {
      name: "api/set-secrets",
      summary: "set the API's Fly secrets from api.env",
      run: async (d) => {
        await requireKeys(
          d,
          "api",
          REQUIRED_KEYS.api,
          "TURSO_GROUP_API_TOKEN is made in the Turso dashboard; WORKER_IMAGE and FLY_API_TOKEN come from --only workers",
        );
        await setSecrets(d, app, "api");
      },
    },
    {
      name: "api/addresses",
      summary:
        "allocate the shared IPv4 and the IPv6 address if the app lacks them",
      run: (d) => allocateAddresses(d, app),
    },
    checkoutStep,
    {
      name: "api/deploy",
      summary:
        "build and deploy the API from the checkout (its release command migrates the control database)",
      run: (d) => deployApp(d, app, STAGING_FILES.api),
    },
    {
      name: "api/scale",
      summary: `make sure ${STANDING_MACHINES} machines run`,
      run: async (d) => void (await d.x.run(flyScale(app, STANDING_MACHINES))),
    },
    {
      name: "api/check",
      summary: "machines healthy in sin and /health from outside Fly",
      run: async (d) => {
        await checkMachines(d, app, STANDING_MACHINES);
        await checkHealth(d, app);
      },
    },
  ];
}

async function ownerInputs(d: r<Deps>) {
  const path = secretPath(d.settings.secretsDir, "api");
  const names = [
    "OPENAI_API_KEY",
    "WORKER_LLM_API_KEY",
    "GOOGLE_CLIENT_IDS",
    "TURSO_GROUP",
    "FLY_WORKER_APP",
    "TURSO_ORGANIZATION",
  ];
  await d.x.act(
    "local",
    `read ${shown(d.settings, d.settings.envFile)} and write ${names.join(", ")} to ${shown(d.settings, path)} (mode 0600)`,
    () => {
      const env = parseEnvFile(readFileSync(d.settings.envFile, "utf8"));
      const openAi = env.OPENAI_API_KEY ?? "";
      if (openAi === "")
        throw new Error(`OPENAI_API_KEY is not in ${d.settings.envFile}`);
      const held = readSecretFile(path);
      const org = held.TURSO_ORGANIZATION ?? d.settings.tursoOrg ?? "";
      if (org === "")
        throw new Error("pass --turso-org <slug> (turso org list)");
      writeSecretEntries(path, {
        OPENAI_API_KEY: openAi,
        WORKER_LLM_API_KEY: openAi,
        ...(env.GOOGLE_CLIENT_IDS === undefined || env.GOOGLE_CLIENT_IDS === ""
          ? {}
          : { GOOGLE_CLIENT_IDS: env.GOOGLE_CLIENT_IDS }),
        TURSO_GROUP,
        FLY_WORKER_APP: STAGING_APPS.workers,
        TURSO_ORGANIZATION: org,
      });
    },
  );
}

const STEPS = {
  relay: relaySteps,
  workers: workersSteps,
  api: apiSteps,
} as const satisfies Record<StagingTarget, () => Step[]>;

/** The steps for the chosen app, or for relay, workers and api in that order; a step shared between apps appears once. */
export function planSteps(only: StagingTarget | undefined): Step[] {
  const seen = new Set<string>();
  return (only === undefined ? STAGING_TARGETS : [only])
    .flatMap((target) => STEPS[target]())
    .filter((step) => !seen.has(step.name) && seen.add(step.name));
}
