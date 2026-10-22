import { AppError } from "@server/common/platform/errors";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { redact } from "../deploy/backend/secrets";
import type { GrantDatabase } from "./grant";
import { parseEnvFile } from "./stack-env";

// Where `scripts/grant-pilot.ts` finds the control DB, and how a failure is reported without leaking the remote
// database's address or token (C133: the staging control DB's credentials live in .secrets/staging/api.env).

/** How long a write waits for the API's locks on the owner-run stack's file; the API may be running. */
const LOCAL_BUSY_TIMEOUT_MS = 10_000;
/** The deepest cause chain a failure message follows. */
const MAX_CAUSES = 4;

/** What `openControlDb` takes, plus every value that must never be printed. */
type GrantConnection = {
  url: string;
  authToken?: string;
  busyTimeoutMs?: number;
  /** The URL, its host and the token: redacted from any failure message. */
  secrets: readonly string[];
};
type ResolvedDatabase =
  | { kind: "ok"; connection: GrantConnection }
  | { kind: "invalid"; message: string };

/** Schemes whose databases are remote and so need a token. */
const TOKEN_SCHEMES: ReadonlySet<string> = new Set(["libsql:", "https:"]);
const SCHEMES: ReadonlySet<string> = new Set([
  "libsql:",
  "https:",
  "http:",
  "file:",
]);

/** The connection for the database the flags name, or what is wrong; reads the env file, never prints its values. */
export function resolveGrantDatabase(
  database: r<GrantDatabase>,
): ResolvedDatabase {
  if (database.kind === "local") return resolveLocal(database.root);
  if (!existsSync(database.envFile))
    return {
      kind: "invalid",
      message: `no such env file: ${database.envFile}`,
    };
  const env = parseEnvFile(readFileSync(database.envFile, "utf8"));
  const url = env.CONTROL_DB_URL ?? "";
  const authToken = env.CONTROL_DB_AUTH_TOKEN ?? "";
  if (url === "")
    return {
      kind: "invalid",
      message: `CONTROL_DB_URL is not in ${database.envFile}`,
    };
  if (!URL.canParse(url) || !SCHEMES.has(new URL(url).protocol))
    return {
      kind: "invalid",
      message: "CONTROL_DB_URL is not a libsql, https, http or file URL",
    };
  const parsed = new URL(url);
  if (authToken === "" && TOKEN_SCHEMES.has(parsed.protocol))
    return {
      kind: "invalid",
      message: `CONTROL_DB_AUTH_TOKEN is not in ${database.envFile}`,
    };
  return {
    kind: "ok",
    connection: {
      url,
      ...(authToken === "" ? {} : { authToken }),
      secrets: [url, parsed.host, authToken].filter((secret) => secret !== ""),
    },
  };
}

function resolveLocal(root: string): ResolvedDatabase {
  const controlPath = join(root, "control.db");
  if (!existsSync(controlPath))
    return {
      kind: "invalid",
      message: `no control database at ${controlPath}; is --root the stack's root?`,
    };
  return {
    kind: "ok",
    connection: {
      url: pathToFileURL(controlPath).href,
      busyTimeoutMs: LOCAL_BUSY_TIMEOUT_MS,
      secrets: [],
    },
  };
}

/** A failure as one line: the error codes and messages down its causes, with every secret replaced. */
export function describeFailure(
  error: unknown,
  secrets: readonly string[],
): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error && parts.length < MAX_CAUSES) {
    parts.push(current instanceof AppError ? current.code : current.message);
    current = current.cause;
  }
  const text = parts.length === 0 ? "unknown error" : parts.join(": ");
  return redact(text, secrets).replace(/\s+/g, " ");
}
