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
import { renderedFile, writeRenderedConfigs } from "./configs";
import { displayPath, type Runner } from "./exec";
import { guardName, type Environment, type StagingTarget } from "./names";
import {
  checkImportable,
  missingKeys,
  readSecretFile,
  secretPath,
  writeSecretEntries,
  type SecretFile,
} from "./secrets";

// The steps the three apps share. Each reads the account or this Mac first and acts only on what is missing, so a
// second run changes nothing; in a dry run the reads are not made, so every command that might run is listed.

export type Settings = {
  /** The environment deployed: its app and database names, Turso group, region and public origins. */
  env: r<Environment>;
  /** The repository root: where configs are written and `git` runs. */
  repo: string;
  /** `.secrets/<environment>`: the files this script writes. */
  secretsDir: string;
  /** `.secrets`: the owner's own files, which are only read. */
  ownerSecretsDir: string;
  /** The owner's `.env`: only its OpenAI key and Google client ids are read, for what the secret file lacks. */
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
  if (
    listing !== undefined &&
    appExists(listing, guardName(d.settings.env, name))
  )
    return d.x.note(`${name} exists`);
  await d.x.run(flyAppsCreate(name, d.settings.org));
}

/** Creates the Turso database in the project's group when the group does not list it. */
export async function createDatabase(d: r<Deps>, name: string) {
  const group = d.settings.env.tursoGroup;
  const listing = await d.x.run(tursoDbList(group));
  const names = (listing ?? "")
    .split("\n")
    .map((line) => line.trim().split(/\s+/)[0]);
  if (listing !== undefined && names.includes(guardName(d.settings.env, name)))
    return d.x.note(`${name} exists`);
  await d.x.run(tursoDbCreate(name, group));
}

/**
 * Puts the database's URL and a token for it only into the secret file. A URL or token the file holds is kept (a token
 * is minted once, never on a rerun) unless the file's URL is not the one Turso reports for the database now: the file
 * was made for another organization or group, so both are replaced and nothing of the old group's is reused.
 */
export async function storeDatabaseCredentials(
  d: r<Deps>,
  database: string,
  file: SecretFile,
  keys: r<{ url: string; token: string }>,
) {
  const path = secretPath(d.settings.secretsDir, file);
  const held = d.x.dryRun ? {} : readSecretFile(path);
  const heldUrl = held[keys.url] ?? "";
  const url = ((await d.x.run(tursoDbUrl(database))) ?? "").trim();
  const stale = heldUrl !== "" && url !== "" && heldUrl !== url;
  if (stale)
    d.x.note(
      `${keys.url} is for another Turso group: replacing it and its token`,
    );
  const missing = [
    ...(heldUrl === "" || stale ? [keys.url] : []),
    ...(stale || (held[keys.token] ?? "") === "" ? [keys.token] : []),
  ];
  const entries: Record<string, string> = {};
  if (missing.includes(keys.url)) entries[keys.url] = url;
  if (missing.includes(keys.token))
    entries[keys.token] = (
      (await d.x.run(tursoDbToken(database))) ?? ""
    ).trim();
  await writeEntries(d, file, entries, missing, stale);
}

/** Writes `entries` into one of the environment's secret files (0600), printing only the key names. */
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

/**
 * Makes a checkout of the commit in a temporary directory, so the build context is exactly that commit, and renders
 * the environment's Fly configs into it.
 */
export async function checkout(d: r<Deps>) {
  const resolved = await d.x.run(gitCommit(d.settings.rev));
  const commit = resolved?.trim() ?? "<commit>";
  const dir =
    (await d.x.act("local", "make a temporary directory", () =>
      mkdtemp(join(tmpdir(), `deploy-${d.settings.env.kind}-`)),
    )) ?? "<checkout>";
  await d.x.run(gitArchive(commit, `${dir}.tar`));
  await d.x.run(tarExtract(`${dir}.tar`, dir));
  d.x.setCheckout(dir, commit);
  await d.x.act(
    "local",
    `render the ${d.settings.env.kind} Fly configs into deploy/rendered/ of the checkout`,
    () => writeRenderedConfigs(dir, d.settings.env),
  );
}

/** The image label prefix of each environment's builds. */
const LABEL = { staging: "stg", production: "prod" } as const;

/** The label a deploy gives its images: the environment's prefix and the commit. */
const imageLabel = (d: r<Deps>, prefix: string = LABEL[d.settings.env.kind]) =>
  `${prefix}-${d.x.commit().slice(0, 12)}`;

/** Deploys the environment's rendered config of an app from the checkout. */
export async function deployApp(d: r<Deps>, target: StagingTarget) {
  await d.x.run(
    flyDeploy(d.settings.env.apps[target], renderedFile(target), imageLabel(d)),
  );
}
