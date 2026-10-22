import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parseEnvFile } from "../../owner-run/stack-env";

// The staging secrets live in `.secrets/staging/` (ignored by Git), one `KEY=value` file per Fly app that has
// secrets, written owner-only (0600). Values are never printed: the functions here return key names only.

export type SecretFile = "api" | "relay";
export const SECRET_FILES = {
  api: "api.env",
  relay: "relay.env",
} as const satisfies Record<SecretFile, string>;

export const STAGING_SECRETS_DIR = ".secrets/staging";
const SECRET_BYTES = 32;
const AUTH_SECRET_BYTES = 48;
const MIN_REDACTED_LENGTH = 8;

export const secretPath = (secretsDir: string, file: SecretFile) =>
  join(secretsDir, SECRET_FILES[file]);

/** The keys scripts/secrets-manifest marks `generated`, and the file each belongs in; tests/deploy checks the table against the manifest. */
export const GENERATED_SECRETS = [
  { file: "api", key: "AUTH_SECRET" },
  { file: "api", key: "JOB_CAPABILITY_SECRET" },
  { file: "api", key: "PUSH_CAPABILITY_SIGNING_KEY" },
  { file: "relay", key: "PUSH_CAPABILITY_PUBLIC_KEY" },
] as const satisfies readonly { file: SecretFile; key: string }[];

const SIGNING_KEY = "PUSH_CAPABILITY_SIGNING_KEY";
const PUBLIC_KEY = "PUSH_CAPABILITY_PUBLIC_KEY";

/** The values a file holds, or none when it does not exist yet. */
export function readSecretFile(path: string): Record<string, string> {
  return existsSync(path) ? parseEnvFile(readFileSync(path, "utf8")) : {};
}

/** The keys of `keys` that the file does not hold (or holds empty). */
export function missingKeys(path: string, keys: readonly string[]): string[] {
  const held = readSecretFile(path);
  return keys.filter((key) => (held[key] ?? "") === "");
}

/**
 * What `fly secrets import` would mangle. Its parser strips one pair of quotes around a value, truncates an unquoted
 * value at an inline `#`, and reads a line at a time, so a value with any of those is refused (by key, never by value).
 */
function assertImportable(key: string, value: string) {
  if (
    value === "" ||
    /[\0\r\n#]/.test(value) ||
    /^["']/.test(value) ||
    value !== value.trim()
  )
    throw new Error(
      `${key} cannot be passed through \`fly secrets import\` (empty, multi-line, quoted, padded or containing "#")`,
    );
}

function ownerOnly(path: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  chmodSync(dirname(path), 0o700);
}

/**
 * Adds `entries` to the file (created 0600 if absent), keeping what it holds: a key already there is left alone
 * unless `replace` is set. Returns the names written.
 */
export function writeSecretEntries(
  path: string,
  entries: r<Record<string, string>>,
  replace = false,
): string[] {
  const held = readSecretFile(path);
  const written = Object.keys(entries).filter(
    (key) => replace || (held[key] ?? "") === "",
  );
  if (written.length === 0) return [];
  for (const key of written) assertImportable(key, entries[key] ?? "");
  const lines = (existsSync(path) ? readFileSync(path, "utf8") : "")
    .split("\n")
    .filter((line) => line !== "");
  const isKey = (line: string, key: string) => line.startsWith(`${key}=`);
  // A replaced key keeps its line's place, so a rerun that changes nothing leaves the file byte for byte as it was.
  const updated = lines.map((line) => {
    const key = written.find((candidate) => isKey(line, candidate));
    return key === undefined ? line : `${key}=${entries[key] ?? ""}`;
  });
  const added = written
    .filter((key) => !lines.some((line) => isKey(line, key)))
    .map((key) => `${key}=${entries[key] ?? ""}`);
  ownerOnly(path);
  writeFileSync(path, `${[...updated, ...added].join("\n")}\n`, {
    mode: 0o600,
  });
  // `mode` applies only when the file is created.
  chmodSync(path, 0o600);
  return written;
}

/** Every value that must never appear in output: the secret files' values, for redacting a command's own error text. */
export function secretValues(secretsDir: string): string[] {
  return (Object.keys(SECRET_FILES) as SecretFile[])
    .flatMap((file) =>
      Object.values(readSecretFile(secretPath(secretsDir, file))),
    )
    .filter((value) => value.length >= MIN_REDACTED_LENGTH);
}

/** `text` with every secret value replaced, for a failed command's error output. */
export function redact(text: string, values: readonly string[]): string {
  return values.reduce((out, value) => out.split(value).join("***"), text);
}

/** The base64 SPKI public key of a base64 PKCS#8 Ed25519 private key, or an error when it is not one. */
function publicKeyOf(signingKey: string): string {
  const key = createPrivateKey({
    key: Buffer.from(signingKey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error(`${SIGNING_KEY} is not an Ed25519 key`);
  return createPublicKey(key)
    .export({ format: "der", type: "spki" })
    .toString("base64");
}

/**
 * Makes each `generated` secret that is missing: the API's session and job secrets and the push capability key pair
 * (the relay holds the public half). A secret that exists is kept, and a public key that does not match the signing
 * key is refused. Returns the names created in each file.
 */
export function generateSecrets(
  secretsDir: string,
): Record<SecretFile, string[]> {
  const api = secretPath(secretsDir, "api");
  const relay = secretPath(secretsDir, "relay");
  const held = readSecretFile(api)[SIGNING_KEY] ?? "";
  const signing =
    held !== ""
      ? held
      : generateKeyPairSync("ed25519")
          .privateKey.export({ format: "der", type: "pkcs8" })
          .toString("base64");
  const derived = publicKeyOf(signing);
  const heldPublic = readSecretFile(relay)[PUBLIC_KEY];
  if (heldPublic !== undefined && heldPublic !== derived)
    throw new Error(`${PUBLIC_KEY} does not match ${SIGNING_KEY}`);
  return {
    api: writeSecretEntries(api, {
      AUTH_SECRET: randomBytes(AUTH_SECRET_BYTES).toString("base64"),
      JOB_CAPABILITY_SECRET: randomBytes(SECRET_BYTES).toString("hex"),
      [SIGNING_KEY]: signing,
    }),
    relay: writeSecretEntries(relay, { [PUBLIC_KEY]: derived }),
  };
}

/** Throws, naming the first key, when the file holds a line `fly secrets import` would mangle. */
export function checkImportable(path: string) {
  for (const [key, value] of Object.entries(readSecretFile(path)))
    assertImportable(key, value);
}

/** Removes `keys` from the file, keeping every other line as it was. Returns the names removed. */
export function removeSecretEntries(
  path: string,
  keys: readonly string[],
): string[] {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "");
  const removed = keys.filter((key) =>
    lines.some((line) => line.startsWith(`${key}=`)),
  );
  if (removed.length === 0) return [];
  const kept = lines.filter(
    (line) => !removed.some((key) => line.startsWith(`${key}=`)),
  );
  writeFileSync(path, kept.length === 0 ? "" : `${kept.join("\n")}\n`, {
    mode: 0o600,
  });
  chmodSync(path, 0o600);
  return removed;
}
