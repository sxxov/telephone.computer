import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type } from "arktype";
import { checkHealth, checkMachines, registrationRoundTrip } from "./checks";
import { flyBuildWorkerImage, flyDeployToken, flyScale } from "./commands";
import { renderedFile } from "./configs";
import { moveToRegion } from "./region";
import { buildWorkerImage, pinWorkerImage } from "./registry";
import { STAGING_TARGETS, type Environment, type StagingTarget } from "./names";
import {
  GROUP_TOKEN,
  movedScope,
  recordedScope,
  retireSecrets,
} from "./turso-scope";
import { parseEnvFile, readFcmServiceAccount } from "../../owner-run/stack-env";
import { SECRETS_MANIFEST, type AppSection } from "../../secrets-manifest";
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

/** The `fly-secret` keys of an app in the manifest: the ones its production config cannot start without. */
const flySecretKeys = (section: AppSection) =>
  SECRETS_MANIFEST[section]
    .filter((row) => row.where === "fly-secret")
    .map((row) => row.key);

/**
 * The keys a staging app's secret file must hold before its secrets are set: the `fly-secret` rows of the
 * manifest (scripts/secrets-manifest) for the app, plus the optional ones staging uses.
 */
const REQUIRED_KEYS = {
  relay: [
    ...flySecretKeys("@server/notification-relay"),
    "FCM_SERVICE_ACCOUNT",
  ],
  api: flySecretKeys("@server/api"),
};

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

function relaySteps(env: r<Environment>): Step[] {
  const app = env.apps.relay;
  const database = env.databases.relay;
  return [
    {
      name: "relay/create-app",
      summary: `create the Fly app ${app} if it does not exist`,
      run: (d) => createApp(d, app),
    },
    {
      name: "relay/create-database",
      summary: `create ${database} in the Turso group ${env.tursoGroup} if missing, and keep its URL and a token in relay.env`,
      run: async (d) => {
        await createDatabase(d, database);
        await storeDatabaseCredentials(d, database, "relay", {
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
      run: (d) => deployApp(d, "relay"),
    },
    {
      name: "relay/move-region",
      summary: `if machines run outside ${env.region}, start the same number there, wait until they are healthy, then destroy the others`,
      run: (d) => moveToRegion(d, app, STANDING_MACHINES),
    },
    {
      name: "relay/scale",
      summary: `make sure ${STANDING_MACHINES} machines run`,
      run: async (d) => void (await d.x.run(flyScale(app, STANDING_MACHINES))),
    },
    {
      name: "relay/check",
      summary: `machines healthy in ${env.region}, /health from outside Fly, a registration round trip`,
      run: async (d) => {
        await checkMachines(d, app, STANDING_MACHINES);
        await checkHealth(d, app);
        await registrationRoundTrip(d);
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

const workerLabel = (d: r<Deps>) => `w-${d.x.commit().slice(0, 12)}`;

function workersSteps(env: r<Environment>): Step[] {
  const app = env.apps.workers;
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
        "build and push the worker image on Fly's remote builder, with no machine, unless the registry already has the tag",
      run: (d) =>
        buildWorkerImage(d, app, renderedFile("workers"), workerLabel(d)),
    },
    {
      name: "workers/pin-image",
      summary:
        "pin the pushed image by its digest from Fly's registry as WORKER_IMAGE in api.env",
      run: (d) => pinWorkerImage(d, app, workerLabel(d)),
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

function apiSteps(env: r<Environment>): Step[] {
  const app = env.apps.api;
  const database = env.databases.control;
  return [
    {
      name: "api/create-app",
      summary: `create the Fly app ${app} if it does not exist`,
      run: (d) => createApp(d, app),
    },
    {
      name: "api/create-database",
      summary: `create ${database} in the Turso group ${env.tursoGroup} if missing, and keep its URL and a token in api.env`,
      run: async (d) => {
        await createDatabase(d, database);
        await storeDatabaseCredentials(d, database, "api", {
          url: "CONTROL_DB_URL",
          token: "CONTROL_DB_AUTH_TOKEN",
        });
      },
    },
    generate,
    {
      name: "api/owner-inputs",
      summary:
        "put the environment's Turso and worker names in api.env, and the OpenAI key (also the worker key, C133) and Google client ids from .env where api.env lacks them",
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
      run: (d) => deployApp(d, "api"),
    },
    {
      name: "api/move-region",
      summary: `if machines run outside ${env.region}, start the same number there, wait until they are healthy, then destroy the others`,
      run: (d) => moveToRegion(d, app, STANDING_MACHINES),
    },
    {
      name: "api/scale",
      summary: `make sure ${STANDING_MACHINES} machines run`,
      run: async (d) => void (await d.x.run(flyScale(app, STANDING_MACHINES))),
    },
    {
      name: "api/check",
      summary: `machines healthy in ${env.region} and /health from outside Fly`,
      run: async (d) => {
        await checkMachines(d, app, STANDING_MACHINES);
        await checkHealth(d, app);
      },
    },
  ];
}

/** The OpenAI key (also the worker key, C133) and the Google client ids from `.env`, for those api.env lacks. */
function envFileInputs(d: r<Deps>, held: r<Record<string, string>>) {
  const has = (key: string) => (held[key] ?? "") !== "";
  if (has("OPENAI_API_KEY") && has("WORKER_LLM_API_KEY")) return {};
  const env = parseEnvFile(readFileSync(d.settings.envFile, "utf8"));
  const openAi = env.OPENAI_API_KEY ?? "";
  if (openAi === "")
    throw new Error(`OPENAI_API_KEY is not in ${d.settings.envFile}`);
  const google = env.GOOGLE_CLIENT_IDS ?? "";
  return {
    OPENAI_API_KEY: openAi,
    WORKER_LLM_API_KEY: openAi,
    ...(google === "" ? {} : { GOOGLE_CLIENT_IDS: google }),
  };
}

async function ownerInputs(d: r<Deps>) {
  const path = secretPath(d.settings.secretsDir, "api");
  const { env } = d.settings;
  await d.x.act(
    "local",
    `write TURSO_GROUP, FLY_WORKER_APP and TURSO_ORGANIZATION to ${shown(d.settings, path)}, and OPENAI_API_KEY, WORKER_LLM_API_KEY and GOOGLE_CLIENT_IDS from ${shown(d.settings, d.settings.envFile)} where it lacks them (mode 0600)`,
    () => {
      const held = readSecretFile(path);
      const org = d.settings.tursoOrg ?? held.TURSO_ORGANIZATION ?? "";
      if (org === "")
        throw new Error("pass --turso-org <slug> (turso org list)");
      // A group token saved for another organization or group is dropped, so `api/set-secrets` stops and asks for the new one.
      if (
        movedScope(recordedScope(d.settings.secretsDir), {
          org,
          group: env.tursoGroup,
        })
      )
        retireSecrets(d.settings.secretsDir, [GROUP_TOKEN]);
      writeSecretEntries(path, envFileInputs(d, held));
      // The environment's own names always win over what the file held.
      writeSecretEntries(
        path,
        {
          TURSO_GROUP: env.tursoGroup,
          FLY_WORKER_APP: env.apps.workers,
          TURSO_ORGANIZATION: org,
        },
        true,
      );
    },
  );
}

const STEPS = {
  relay: relaySteps,
  workers: workersSteps,
  api: apiSteps,
} as const satisfies Record<StagingTarget, (env: r<Environment>) => Step[]>;

/** The steps for the chosen app, or for relay, workers and api in that order; a step shared between apps appears once. */
export function planSteps(
  env: r<Environment>,
  only: StagingTarget | undefined,
): Step[] {
  const seen = new Set<string>();
  return (only === undefined ? STAGING_TARGETS : [only])
    .flatMap((target) => STEPS[target](env))
    .filter((step) => !seen.has(step.name) && seen.add(step.name));
}
