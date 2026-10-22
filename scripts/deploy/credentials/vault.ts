import { chmodSync, copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  readSecretFile,
  removeSecretEntries,
  writeSecretEntries,
} from "../backend/secrets";
import type { Credential, Place } from "./types";

// Where an environment's values live: one `KEY=value` file per place in `.secrets/<environment>/` (owner-only, ignored
// by Git), and the downloaded files the owner hands over, copied beside them. Values are never printed here.

export const PLACE_FILES = {
  api: "api.env",
  relay: "relay.env",
  app: "app.env",
  signing: "signing.env",
} as const satisfies Record<Place, string>;

const MIN_REDACTED_LENGTH = 8;

export type Vault = {
  readonly dir: string;
  /** The value of `key` in the first of `places` that holds it, or "". */
  get(key: string, places: readonly Place[]): string;
  /** Writes `value` to every place, replacing what was there. */
  set(key: string, value: string, places: readonly Place[]): void;
  remove(key: string, places: readonly Place[]): void;
  /** Every value long enough to recognize, for redacting command output. */
  values(): string[];
};

export function openVault(dir: string): Vault {
  const path = (place: Place) => join(dir, PLACE_FILES[place]);
  return {
    dir,
    get(key, places) {
      for (const place of places) {
        const value = readSecretFile(path(place))[key] ?? "";
        if (value !== "") return value;
      }
      return "";
    },
    set(key, value, places) {
      for (const place of places)
        writeSecretEntries(path(place), { [key]: value }, true);
    },
    remove(key, places) {
      for (const place of places) removeSecretEntries(path(place), [key]);
    },
    values() {
      return (Object.keys(PLACE_FILES) as Place[])
        .flatMap((place) => Object.values(readSecretFile(path(place))))
        .filter((value) => value.length >= MIN_REDACTED_LENGTH);
    },
  };
}

/** A `.p8` key's base64 body on one line, without its BEGIN and END lines: how the apps take Apple's keys. */
function p8Body(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("-----"))
    .join("")
    .replace(/\s/g, "");
}

/** The PEM text of a key body kept on one line. */
export function p8Pem(body: string): string {
  const lines = body.match(/.{1,64}/g) ?? [];
  return [
    "-----BEGIN PRIVATE KEY-----",
    ...lines,
    "-----END PRIVATE KEY-----",
  ].join("\n");
}

/** A path as the owner typed or dropped it into the terminal: quotes, a leading `~` and escaped spaces undone. */
export function typedPath(typed: string, home: string): string {
  const unquoted = typed.trim().replace(/^(['"])(.*)\1$/, "$2");
  const unescaped = unquoted.replace(/\\(.)/g, "$1");
  return resolve(unescaped.replace(/^~(?=\/|$)/, home));
}

/**
 * The value a downloaded file becomes, given its text: JSON on one line, a `.p8` body on one line, or (for a `copy`)
 * the text itself, which `keepCopy` then copies.
 */
export function valueOfFile(credential: r<Credential>, text: string): string {
  if (credential.input === "json")
    return JSON.stringify(JSON.parse(text) as unknown);
  if (credential.input === "p8") return p8Body(text);
  return text;
}

/** Copies the owner's file into the secrets directory (0600) and returns the copy's path, the value kept. */
export function keepCopy(dir: string, fileName: string, source: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = join(dir, fileName);
  if (resolve(source) !== target) copyFileSync(source, target);
  chmodSync(target, 0o600);
  return target;
}

/** The text of a file the owner pointed at, or why it cannot be read. */
export function readOwnerFile(
  path: string,
): { kind: "read"; text: string } | { kind: "unreadable"; reason: string } {
  try {
    return { kind: "read", text: readFileSync(path, "utf8") };
  } catch (error) {
    if (error instanceof Error && "code" in error)
      return {
        kind: "unreadable",
        reason: `cannot read ${path} (${String(error.code)})`,
      };
    throw error;
  }
}
