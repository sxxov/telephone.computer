import type { Profile } from "../profile";

// One credential or setting the owner supplies: what it is, when it is needed, how to make it (step by step, with the
// console's address), how to tell a wrong value from a right one, and how to show which one is saved without printing
// it. The wizard (wizard.ts) walks the catalogue (catalog.ts) in order.

/**
 * The file a value is kept in, in `.secrets/<environment>/`: `api` and `relay` become those apps' Fly secrets, `app`
 * is read by the app build, and `signing` only by this program's build steps.
 */
export type Place = "api" | "relay" | "app" | "signing";

export type Need = "required" | "optional" | "unused";

/**
 * How the owner hands the value over: typed hidden (`secret`), typed (`text`), or as the path of a downloaded file.
 * A `json` file is kept as one line of JSON, a `p8` key as its base64 body on one line, and a `copy` is copied into
 * the secrets directory and the value is the copy's path.
 */
type Input = "secret" | "text" | "json" | "p8" | "copy";

type HttpInit = {
  method: "GET";
  headers?: Record<string, string>;
  signal: AbortSignal;
};

export type CredentialContext = {
  profile: r<Profile>;
  /** The repository root: the owner's `.env` and `.secrets/` are offered from here. */
  repo: string;
  /** `fetch`, replaceable for tests. Only the free, read-only checks below call it. */
  http: (url: string, init: r<HttpInit>) => Promise<Response>;
  /** The saved value of another key, or "" (for checks that compare two values). */
  saved: (key: string) => string;
};

/** What a live check found: fine, wrong (with the reason), or unknown (no network, a service error). */
export type Verdict =
  | { kind: "ok"; note?: string }
  | { kind: "wrong"; reason: string }
  | { kind: "unknown"; reason: string };

export type Credential = {
  key: string;
  places: readonly Place[];
  /** A short name: "OpenAI API key". */
  title: string;
  /** What it does, and what happens without it. */
  why: string;
  need: (profile: r<Profile>) => Need;
  input: Input;
  /** For a `copy`: the file name the copy is kept under. */
  fileName?: string;
  /** How to make it, one step per line. */
  guide: (profile: r<Profile>) => readonly string[];
  /** Why the value (for a file: its text) cannot be right, or undefined when it can. */
  problem: (value: string, context: r<CredentialContext>) => string | undefined;
  /** Which value it is, safe to print: an account, a project, the last few characters. Never the value. */
  describe: (value: string) => string;
  /** A free, read-only call that shows the value works. */
  verify?: (value: string, context: r<CredentialContext>) => Promise<Verdict>;
  /**
   * A value the owner already has elsewhere (`.env`, `.secrets/`), offered before asking. For a file input the value
   * is the file's text and `path` is the file.
   */
  found?: (context: r<CredentialContext>) => Found | undefined;
};

type Found = { value: string; where: string; path?: string };

/** The last `count` characters of a secret, the usual way consoles name their keys. */
export const tail = (value: string, count = 4) => `…${value.slice(-count)}`;
