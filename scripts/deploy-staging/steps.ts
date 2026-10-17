import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "arktype";
import {
  flyAllocateV4,
  flyAllocateV6,
  flyAppsCreate,
  flyAppsList,
  flyDeploy,
  flyIpsList,
  flySecretsImport,
  gitArchive,
  gitCommit,
  tarExtract,
  tursoDbCreate,
  tursoDbList,
  tursoDbToken,
  tursoDbUrl,
} from "./commands";
import { displayPath, type Runner } from "./exec";
import { stagingName } from "./names";
import {
  checkImportable,
  missingKeys,
  secretPath,
  writeSecretEntries,
  type SecretFile,
} from "./secrets";

// The steps the three apps share. Each reads the account or this Mac first and acts only on what is missing, so a
// second run changes nothing; in a dry run the reads are not made, so every command that might run is listed.

export type Settings = {
  /** The repository root: where configs are written and `git` runs. */
  repo: string;
  /** `.secrets/staging`: the files this script writes. */
  secretsDir: string;
  /** `.secrets`: the owner's own files, which are only read. */
  ownerSecretsDir: string;
  /** The owner's `.env`: only its OpenAI key and Google client ids are read. */
  envFile: string;
  /** The Fly organization the apps are created in. */
  org: string;
  /** The commit to deploy: a revision `git` resolves in the repository. */
  rev: string;
  /** The Turso organization slug the API's Platform API calls use; read from the secret file when unset. */
  tursoOrg: string | undefined;
};

export type Deps = {
  x: Runner;
  settings: Settings;
  /** `fetch`, replaceable for tests. */
  http: (url: string, init: r<HttpInit>) => Promise<Response>;
  /** The wait between retries, replaceable for tests. */
  sleep?: (ms: number, signal: r<AbortSignal>) => Promise<void>;
};
type HttpInit = {
  method: "GET" | "HEAD" | "POST" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  signal: AbortSignal;
};

export type Step = {
  name: string;
  summary: string;
  run: (deps: r<Deps>) => Promise<void>;
};

/** A path as printed: relative to the repository when it is inside it. */
export const shown = (settings: r<Settings>, path: string) =>
  displayPath(settings.repo, path);

const AppRows = type({ "Name?": "string", "name?": "string" }).array();

/** True when the app is in `fly apps list --json`; an unexpected shape is an error, never "missing". */
function appExists(listing: string, name: string): boolean {
  const rows = AppRows((JSON.parse(listing) as unknown) ?? []);
  if (rows instanceof type.errors)
    throw new Error("unexpected `fly apps list --json` output");
  return rows.some((row) => (row.Name ?? row.name) === name);
}

/** Creates the Fly app when it is not in the account. It costs nothing until its first deploy. */
export async function createApp(d: r<Deps>, name: string) {
  const listing = await d.x.run(flyAppsList());
  if (listing !== undefined && appExists(listing, stagingName(name)))
    return d.x.note(`${name} exists`);
  await d.x.run(flyAppsCreate(name, d.settings.org));
}

/** Creates the Turso database in the project's group when the group does not list it. */
export async function createDatabase(d: r<Deps>, name: string) {
  const listing = await d.x.run(tursoDbList());
  const names = (listing ?? "")
    .split("\n")
    .map((line) => line.trim().split(/\s+/)[0]);
  if (listing !== undefined && names.includes(stagingName(name)))
    return d.x.note(`${name} exists`);
  await d.x.run(tursoDbCreate(name));
}

/**
 * Puts the database's URL and a token for it only into the secret file, for each the file does not already hold
 * (a token is minted once, never on a rerun).
 */
export async function storeDatabaseCredentials(
  d: r<Deps>,
  database: string,
  file: SecretFile,
  keys: r<{ url: string; token: string }>,
) {
  const path = secretPath(d.settings.secretsDir, file);
  const missing = d.x.dryRun
    ? [keys.url, keys.token]
    : missingKeys(path, [keys.url, keys.token]);
  const entries: Record<string, string> = {};
  if (missing.includes(keys.url))
    entries[keys.url] = ((await d.x.run(tursoDbUrl(database))) ?? "").trim();
  if (missing.includes(keys.token))
    entries[keys.token] = (
      (await d.x.run(tursoDbToken(database))) ?? ""
    ).trim();
  await writeEntries(d, file, entries, missing);
}

/** Writes `entries` into a staging secret file (0600), printing only the key names. */
export async function writeEntries(
  d: r<Deps>,
  file: SecretFile,
  entries: r<Record<string, string>>,
  names: readonly string[],
  replace = false,
) {
  const path = secretPath(d.settings.secretsDir, file);
  if (!d.x.dryRun && names.length === 0)
    return d.x.note(`${shown(d.settings, path)} already holds these`);
  await d.x.act(
    "local",
    `write ${names.join(", ")} to ${shown(d.settings, path)} (mode 0600)`,
    () => writeSecretEntries(path, entries, replace),
  );
}

/** Stops with the names of the keys the secret file still lacks, so nothing is set half-complete. */
export async function requireKeys(
  d: r<Deps>,
  file: SecretFile,
  keys: readonly string[],
  hint: string,
) {
  const path = secretPath(d.settings.secretsDir, file);
  await d.x.act(
    "local",
    `require ${keys.length} keys in ${shown(d.settings, path)}`,
    () => {
      const missing = missingKeys(path, keys);
      if (missing.length > 0)
        throw new Error(
          `${shown(d.settings, path)} lacks ${missing.join(", ")}: ${hint}`,
        );
    },
  );
}

/** Sets the app's secrets from its file (staged: the deploy that follows applies them). */
export async function setSecrets(d: r<Deps>, app: string, file: SecretFile) {
  const path = secretPath(d.settings.secretsDir, file);
  await d.x.act(
    "local",
    `check ${shown(d.settings, path)} imports cleanly`,
    () => checkImportable(path),
  );
  await d.x.run(flySecretsImport(app, path));
}

const IpRows = type({ "Type?": "string", "type?": "string" }).array();

/** Allocates the shared IPv4 and the IPv6 address the app lacks. Never a dedicated IPv4. */
export async function allocateAddresses(d: r<Deps>, app: string) {
  const listing = await d.x.run(flyIpsList(app));
  const rows = IpRows((JSON.parse(listing ?? "[]") as unknown) ?? []);
  if (rows instanceof type.errors)
    throw new Error("unexpected `fly ips list --json` output");
  const kinds = rows.map((row) => (row.Type ?? row.type ?? "").toLowerCase());
  const has4 = kinds.some((kind) => kind.includes("v4"));
  const has6 = kinds.some(
    (kind) => kind.includes("v6") && !kind.includes("private"),
  );
  if (!has4) await d.x.run(flyAllocateV4(app));
  if (!has6) await d.x.run(flyAllocateV6(app));
}

/** Makes a checkout of the commit in a temporary directory, so the build context is exactly that commit. */
export async function checkout(d: r<Deps>) {
  const resolved = await d.x.run(gitCommit(d.settings.rev));
  const commit = resolved?.trim() ?? "<commit>";
  const dir =
    (await d.x.act("local", "make a temporary directory", () =>
      mkdtemp(join(tmpdir(), "deploy-staging-")),
    )) ?? "<checkout>";
  await d.x.run(gitArchive(commit, `${dir}.tar`));
  await d.x.run(tarExtract(`${dir}.tar`, dir));
  d.x.setCheckout(dir, commit);
}

/** Deploys the staging config of an app from the checkout. */
export async function deployApp(d: r<Deps>, app: string, config: string) {
  await d.x.run(flyDeploy(app, config, d.x.commit().slice(0, 12)));
}
