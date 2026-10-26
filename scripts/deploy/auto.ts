import { resolve } from "node:path";
import { parseEnvFile } from "../owner-run/stack-env";
import { readOwnerFile } from "./credentials/vault";
import { replacedKeys, usageOf, type Flags } from "./flags";
import type { Auto } from "./prompt";

// The answers a run was given without a person: its flags, `--yes`, and the keys it was handed outside the command line
// (the `--keys-from` dotenv file, then environment variables with the key's own name).

export type AutoSources = {
  /** Whether a person can type an answer (standard input is a terminal). */
  interactive: boolean;
  env: r<Record<string, string | undefined>>;
  /** The `--keys-from` file's keys and where they came from, empty when there is none. */
  keys: r<Record<string, string>>;
  keysFile: string;
};

/** The dotenv file of `--keys-from` (relative to the repository), or why it cannot be read. */
export function readKeysFile(
  repo: string,
  flags: Flags,
): { file: string; keys: Record<string, string> } | string {
  const given = flags["keys-from"];
  if (typeof given !== "string") return { file: "", keys: {} };
  const file = resolve(repo, given);
  const read = readOwnerFile(file);
  return read.kind === "unreadable"
    ? `--keys-from ${given}: ${read.reason}`
    : { file: given, keys: parseEnvFile(read.text) };
}

export function makeAuto(flags: Flags, sources: r<AutoSources>): Auto {
  const replace = new Set(replacedKeys(flags));
  const auto: Auto = {
    yes: flags.yes === true,
    interactive: sources.interactive,
    flag: (name) => flags[name],
    supplied(key) {
      const fromFile = sources.keys[key] ?? "";
      if (fromFile !== "")
        return { value: fromFile, where: `${sources.keysFile} (--keys-from)` };
      const fromEnv = sources.env[key] ?? "";
      return fromEnv === ""
        ? undefined
        : { value: fromEnv, where: "the environment" };
    },
    replaces: (key) => replace.has(key),
    usage: usageOf,
  };
  return auto;
}
