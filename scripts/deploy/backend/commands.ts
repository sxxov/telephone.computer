import { DEPLOY_TIMEOUT_MS, type Command } from "./exec";

// Every command the deploy script can run, as data. `fly` and `turso` run with the owner's own login on this Mac;
// each names its environment's app or database explicitly, and none is ever given a name from the account's listings.

const app = (name: string) => ({ kind: "app", name }) as const;
const database = (name: string) => ({ kind: "database", name }) as const;

/** The account's apps, as JSON: the only listing that names other projects' apps; its output is only searched. */
export const flyAppsList = (): Command => ({
  effect: "read",
  argv: ["fly", "apps", "list", "--json"],
});

export const flyAppsCreate = (name: string, org: string): Command => ({
  effect: "change",
  argv: ["fly", "apps", "create", name, "--org", org, "--yes"],
  target: app(name),
});

export const flyIpsList = (name: string): Command => ({
  effect: "read",
  argv: ["fly", "ips", "list", "--app", name, "--json"],
  target: app(name),
});

/** Shared IPv4 and the IPv6 address are free; a dedicated IPv4 costs US$2 a month, so it is never allocated. */
export const flyAllocateV4 = (name: string): Command => ({
  effect: "change",
  argv: ["fly", "ips", "allocate-v4", "--shared", "--app", name, "--yes"],
  target: app(name),
});

export const flyAllocateV6 = (name: string): Command => ({
  effect: "change",
  argv: ["fly", "ips", "allocate-v6", "--app", name],
  target: app(name),
});

/** Sets the secrets from a file on standard input, staged for the deploy that follows (the value is never an argument). */
export const flySecretsImport = (name: string, file: string): Command => ({
  effect: "change",
  argv: ["fly", "secrets", "import", "--stage", "--app", name],
  stdinFile: file,
  target: app(name),
});

/**
 * Builds on Fly's remote builder from the checkout of the commit, with no public address allocated by the deploy. The
 * image is labelled `<label>`, for example `stg-<commit>`.
 */
export const flyDeploy = (
  name: string,
  config: string,
  label: string,
): Command => ({
  effect: "change",
  argv: [
    "fly",
    "deploy",
    "--config",
    config,
    "--app",
    name,
    "--remote-only",
    "--no-public-ips",
    "--yes",
    "--image-label",
    label,
  ],
  cwd: "checkout",
  stream: true,
  timeoutMs: DEPLOY_TIMEOUT_MS,
  target: app(name),
});

/** Builds and pushes the worker image without creating a machine: the worker app never gets a standing machine. */
export const flyBuildWorkerImage = (
  name: string,
  config: string,
  label: string,
): Command => ({
  effect: "change",
  argv: [
    "fly",
    "deploy",
    "--config",
    config,
    "--app",
    name,
    "--remote-only",
    "--build-only",
    "--push",
    "--image-label",
    label,
  ],
  cwd: "checkout",
  stream: true,
  timeoutMs: DEPLOY_TIMEOUT_MS,
  target: app(name),
});

export const flyScale = (name: string, count: number): Command => ({
  effect: "change",
  argv: ["fly", "scale", "count", String(count), "--app", name, "--yes"],
  target: app(name),
});

export const flyMachines = (name: string): Command => ({
  effect: "read",
  argv: ["fly", "machine", "list", "--app", name, "--json"],
  target: app(name),
});

/**
 * A copy of the machine (its image, settings and health checks) started in `region`: how an app moves region, since
 * `fly deploy` updates machines where they are. The copy is a new machine and the original is left running.
 */
export const flyMachineClone = (
  name: string,
  machine: string,
  region: string,
): Command => ({
  effect: "change",
  argv: ["fly", "machine", "clone", machine, "--region", region, "--app", name],
  target: app(name),
});

/** Destroys one machine of the environment's app; `--force` because it is running. Only after its replacement is healthy. */
export const flyMachineDestroy = (name: string, machine: string): Command => ({
  effect: "change",
  argv: ["fly", "machine", "destroy", machine, "--force", "--app", name],
  target: app(name),
});

/** The Machines API token the API holds: a deploy token for the worker app only. Its output is the secret. */
export const flyDeployToken = (name: string): Command => ({
  effect: "change",
  argv: [
    "fly",
    "tokens",
    "create",
    "deploy",
    "--app",
    name,
    "--name",
    "api-machine-manager",
    "--expiry",
    "8760h",
  ],
  target: app(name),
});

/**
 * The owner's Fly access token, from flyctl's own config. Its output is the secret: the caller holds it in memory
 * and sends it only in a request header to Fly's registry, never printing, logging or writing it.
 */
export const flyAuthToken = (): Command => ({
  effect: "read",
  argv: ["fly", "auth", "token"],
});

/** Lists the databases of the project's one group, so the names are searched and nothing else is read. */
export const tursoDbList = (group: string): Command => ({
  effect: "read",
  argv: ["turso", "db", "list", "--group", group],
});

export const tursoDbCreate = (name: string, group: string): Command => ({
  effect: "change",
  argv: ["turso", "db", "create", name, "--group", group, "--wait"],
  target: database(name),
});

export const tursoDbUrl = (name: string): Command => ({
  effect: "read",
  argv: ["turso", "db", "show", name, "--url"],
  target: database(name),
});

/** A token for this database only; it does not expire, as turso's default. Its output is the secret. */
export const tursoDbToken = (name: string): Command => ({
  effect: "change",
  argv: ["turso", "db", "tokens", "create", name],
  target: database(name),
});

export const gitCommit = (rev: string): Command => ({
  effect: "local",
  argv: ["git", "rev-parse", "--verify", `${rev}^{commit}`],
});

export const gitArchive = (commit: string, tar: string): Command => ({
  effect: "local",
  argv: ["git", "archive", "--format=tar", "--output", tar, commit],
});

export const tarExtract = (tar: string, dir: string): Command => ({
  effect: "local",
  argv: ["tar", "-xf", tar, "-C", dir],
});
