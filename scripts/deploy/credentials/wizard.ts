import { existsSync, readFileSync } from "node:fs";
import {
  choose,
  confirm,
  instructions,
  mark,
  text,
  unattended,
  type Io,
} from "../prompt";
import { today, type Profile } from "../profile";
import { CATALOG } from "./catalog";
import type { Credential, CredentialContext, Need, Verdict } from "./types";
import {
  keepCopy,
  readOwnerFile,
  typedPath,
  valueOfFile,
  type Vault,
} from "./vault";

// Walks the catalogue: for each credential the owner's choices need, a saved one is shown (never its value) and either
// kept, replaced or removed; a missing one is offered from where the owner already has it, or explained step by step
// and asked for. Every value is checked for form, and with a free read-only call where one exists, before it is kept.

export type WizardDeps = {
  io: r<Io>;
  vault: Vault;
  context: r<CredentialContext>;
  /** The profile; its `confirmed` dates are written here. */
  profile: wr<Profile>;
  home: string;
  now: () => Date;
};

const isFile = (credential: r<Credential>) =>
  credential.input === "json" ||
  credential.input === "p8" ||
  credential.input === "copy";

/** What `problem` and `describe` read: the file's text for a kept copy, the value itself otherwise. */
function contentOf(credential: r<Credential>, value: string): string {
  if (credential.input !== "copy") return value;
  return existsSync(value) ? readFileSync(value, "utf8") : "";
}

function remember(d: r<WizardDeps>, key: string) {
  const w = d.profile.confirmed as wr.unsafe<typeof d.profile.confirmed>;
  w[key] = today(d.now());
}

async function check(
  d: r<WizardDeps>,
  credential: r<Credential>,
  content: string,
): Promise<Verdict> {
  if (credential.verify === undefined) return { kind: "ok" };
  const verdict = await credential.verify(content, d.context);
  if (verdict.kind === "ok")
    d.io.print(
      mark.ok(`works${verdict.note === undefined ? "" : ` (${verdict.note})`}`),
    );
  else if (verdict.kind === "wrong") d.io.print(mark.bad(verdict.reason));
  else d.io.print(mark.warn(`could not check it: ${verdict.reason}`));
  return verdict;
}

/** Keeps a value: a file is copied into the secrets directory first. */
function store(
  d: r<WizardDeps>,
  credential: r<Credential>,
  value: string,
  source: string | undefined,
) {
  const kept =
    credential.input === "copy"
      ? keepCopy(
          d.vault.dir,
          credential.fileName ?? credential.key,
          source ?? "",
        )
      : value;
  d.vault.set(credential.key, kept, credential.places);
  remember(d, credential.key);
  d.io.print(
    mark.ok(`saved ${credential.describe(contentOf(credential, kept))}`),
  );
}

/** A saved value, shown and confirmed. True when the credential needs nothing more. */
async function reviewSaved(
  d: r<WizardDeps>,
  credential: r<Credential>,
  saved: string,
  need: Need,
): Promise<boolean> {
  const content = contentOf(credential, saved);
  const problem =
    content === ""
      ? "the saved file is gone"
      : credential.problem(content, d.context);
  if (problem !== undefined) {
    d.io.print(mark.bad(`the saved one cannot be used: ${problem}`));
    return false;
  }
  const when = d.profile.confirmed[credential.key];
  d.io.print(
    mark.ok(
      `saved: ${credential.describe(content)}${when === undefined ? "" : `, last confirmed ${when}`}`,
    ),
  );
  const verdict = await check(d, credential, content);
  const action = await choose(
    d.io,
    "Is this still the right one?",
    [
      { value: "keep", label: "Yes, keep it" },
      { value: "replace", label: "No, I will give a new one" },
      ...(need === "optional"
        ? [{ value: "remove", label: "Remove it (turns this off)" } as const]
        : []),
    ],
    verdict.kind === "wrong" ? "replace" : "keep",
  );
  if (action === "keep") remember(d, credential.key);
  if (action === "remove") d.vault.remove(credential.key, credential.places);
  return action !== "replace";
}

/** A value the owner already has elsewhere, offered. True when it was taken. */
async function offerFound(
  d: r<WizardDeps>,
  credential: r<Credential>,
): Promise<boolean> {
  const found = credential.found?.(d.context);
  if (found === undefined) return false;
  const value =
    isFile(credential) && credential.input !== "copy"
      ? valueOfFile(credential, found.value)
      : found.value;
  if (
    credential.problem(
      credential.input === "copy" ? found.value : value,
      d.context,
    ) !== undefined
  )
    return false;
  d.io.print(
    mark.info(`found ${credential.describe(found.value)} in ${found.where}`),
  );
  if (!(await confirm(d.io, "Use it?", true))) return false;
  if ((await check(d, credential, value)).kind === "wrong") return false;
  store(d, credential, value, found.path);
  return true;
}

type FileAnswer =
  | { content: string; text: string; path: string | undefined }
  | { problem: string };

/** The file at a typed path as the credential's value, or why it cannot be used. */
function readFileAnswer(
  d: r<WizardDeps>,
  credential: r<Credential>,
  typed: string,
): FileAnswer {
  const path = typedPath(typed, d.home);
  const read = readOwnerFile(path);
  if (read.kind === "unreadable") return { problem: read.reason };
  let content: string;
  try {
    content = valueOfFile(credential, read.text);
  } catch (error) {
    if (error instanceof SyntaxError)
      return { problem: "the file is not JSON" };
    throw error;
  }
  const problem = credential.problem(
    credential.input === "copy" ? read.text : content,
    d.context,
  );
  return problem === undefined
    ? { content, text: read.text, path }
    : { problem };
}

/** Asks for a file until one reads and passes; returns its kept value and path, or undefined to skip. */
async function askFile(
  d: r<WizardDeps>,
  credential: r<Credential>,
  optional: boolean,
) {
  let found: FileAnswer | undefined;
  const path = await text(d.io, "Path of the file", {
    ...(optional ? { fallback: "" } : {}),
    problem: (typed) => {
      found = readFileAnswer(d, credential, typed);
      return "problem" in found ? found.problem : undefined;
    },
  });
  return path === "" || found === undefined || "problem" in found
    ? undefined
    : { content: found.content, path: found.path };
}

/** Asks until a value passes its checks (or the owner keeps one a live check doubted). */
async function askFor(
  d: r<WizardDeps>,
  credential: r<Credential>,
  optional: boolean,
) {
  for (;;) {
    const answer = isFile(credential)
      ? await askFile(d, credential, optional)
      : {
          content: await text(d.io, credential.title, {
            ...(optional ? { fallback: "" } : {}),
            hidden: credential.input === "secret",
            problem: (value) => credential.problem(value, d.context),
          }),
          path: undefined,
        };
    if (answer === undefined || answer.content === "") return;
    const shown =
      credential.input === "copy"
        ? readFileSync(answer.path ?? "", "utf8")
        : answer.content;
    const verdict = await check(d, credential, shown);
    if (
      verdict.kind !== "wrong" ||
      (await choose(
        d.io,
        "Use it anyway?",
        [
          { value: "retry", label: "No, try another" },
          { value: "keep", label: "Yes, use it" },
        ],
        "retry",
      )) === "keep"
    )
      return store(d, credential, answer.content, answer.path);
  }
}

/** What a run with nobody to ask could not settle: the required keys still missing, and keys that were refused. */
export type Outcome = { missing: string[]; refused: string[] };

/**
 * The value an unattended run was handed for the key (the `--keys-from` file, then the environment): a file credential
 * takes a path, or for JSON and a `.p8` key the content itself. The same form checks and free live checks as a typed
 * value apply; a wrong one is refused, never kept.
 */
async function takeSupplied(
  d: r<WizardDeps>,
  credential: r<Credential>,
  out: wr<Outcome>,
): Promise<"taken" | "refused" | "none"> {
  const given = d.io.auto?.supplied(credential.key);
  if (given === undefined) return "none";
  d.io.print(mark.info(`${credential.key} given by ${given.where}`));
  let answer: FileAnswer;
  if (!isFile(credential)) {
    const problem = credential.problem(given.value, d.context);
    answer =
      problem === undefined
        ? { content: given.value, text: given.value, path: undefined }
        : { problem };
  } else {
    answer = readFileAnswer(d, credential, given.value);
    if ("problem" in answer && credential.input !== "copy") {
      const inline = inlineAnswer(d, credential, given.value);
      if (inline !== undefined) answer = inline;
    }
  }
  const refuse = (reason: string) => {
    d.io.print(mark.bad(`${credential.key} is refused: ${reason}`));
    out.refused.push(`${credential.key} (${reason})`);
    return "refused" as const;
  };
  if ("problem" in answer) return refuse(answer.problem);
  const verdict = await check(d, credential, answer.text);
  if (verdict.kind === "wrong") return refuse(verdict.reason);
  store(d, credential, answer.content, answer.path);
  return "taken";
}

/** A JSON or `.p8` value given as its content, not as the path of a file. */
function inlineAnswer(
  d: r<WizardDeps>,
  credential: r<Credential>,
  raw: string,
): FileAnswer | undefined {
  let content: string;
  try {
    content = valueOfFile(credential, raw);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const problem = credential.problem(content, d.context);
  if (problem === undefined) return { content, text: content, path: undefined };
  return credential.input === "json" && raw.trimStart().startsWith("{")
    ? { problem }
    : undefined;
}

/** What is left for a key nothing has settled: skipped (optional), left to the report (nobody to ask), or asked for. */
async function askOrSkip(
  d: r<WizardDeps>,
  credential: r<Credential>,
  need: Need,
  saved: string,
  out: wr<Outcome>,
) {
  if (
    need === "optional" &&
    saved === "" &&
    !(await confirm(d.io, "Set it up now?", false))
  )
    return;
  if (unattended(d.io)) {
    // Nobody can be asked for it: a required key (or a saved one that cannot be used) stops the run, listed by name.
    if (need === "required" || saved !== "") {
      d.io.print(mark.bad("not given, and nobody can be asked for it"));
      out.missing.push(credential.key);
    }
    return;
  }
  instructions(d.io, "How to get it", credential.guide(d.profile));
  await askFor(d, credential, need === "optional");
}

/** One credential: reviewed, supplied, offered, or explained and asked for. */
async function walk(
  d: r<WizardDeps>,
  credential: r<Credential>,
  need: Need,
  position: string,
  out: wr<Outcome>,
) {
  d.io.print(
    `\n  ${position} ${credential.title}${need === "optional" ? " (optional)" : ""}`,
  );
  d.io.print(mark.info(credential.why));
  const saved = d.vault.get(credential.key, credential.places);
  const replacing = d.io.auto?.replaces(credential.key) === true;
  if (saved !== "" && !replacing) {
    if (await reviewSaved(d, credential, saved, need)) return;
  } else if ((await takeSupplied(d, credential, out)) !== "none") {
    // A supplied value fills a missing key; it replaces a saved one only when `--replace-keys` names the key.
    return;
  } else if (await offerFound(d, credential)) return;
  await askOrSkip(d, credential, need, saved, out);
}

/** Values kept for a feature the owner has since turned off: they would still reach the app, so offer to remove them. */
async function clearUnused(d: r<WizardDeps>) {
  for (const credential of CATALOG) {
    if (credential.need(d.profile) !== "unused") continue;
    if (d.vault.get(credential.key, credential.places) === "") continue;
    d.io.print(
      mark.warn(`${credential.title} is saved, but nothing you chose uses it`),
    );
    if (await confirm(d.io, "Remove it from this environment?", true))
      d.vault.remove(credential.key, credential.places);
  }
}

export async function runCredentialWizard(d: r<WizardDeps>): Promise<Outcome> {
  const out: Outcome = { missing: [], refused: [] };
  const needed = CATALOG.map((credential) => ({
    credential,
    need: credential.need(d.profile),
  })).filter((item) => item.need !== "unused");
  for (const [index, item] of needed.entries())
    await walk(
      d,
      item.credential,
      item.need,
      `(${index + 1}/${needed.length})`,
      out,
    );
  await clearUnused(d);
  return out;
}
