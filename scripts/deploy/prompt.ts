import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

// The interactive deploy's conversation with the person at the keyboard. Every question has a default that Enter
// accepts, every answer is checked and asked again until it is valid, and a secret is typed without being echoed.
// Tests drive the same functions through a scripted `Io`.
//
// A run without a person at the keyboard answers through `Io.auto` instead: a flag answers its own question, `--yes`
// takes the default of every other, and a question nobody can answer stops the run naming the flag that answers it.

export type Io = {
  print(line: string): void;
  /** One line typed by the person. A hidden answer is not echoed: it is a secret. */
  ask(question: string, hidden: boolean): Promise<string>;
  close(): void;
  /** How questions are answered without the person; absent when every question is asked. */
  auto?: Auto;
};

/** The answers a run was given on its command line. */
export type Auto = {
  /** `--yes`: every question a flag does not answer takes its default. */
  yes: boolean;
  /** Whether a person can type an answer (standard input is a terminal). */
  interactive: boolean;
  /** The value of a flag (a switch or a yes/no flag is a boolean), or undefined when it was not given. */
  flag(name: string): string | boolean | undefined;
  /** A key the owner supplied outside the command line: the `--keys-from` file, then the environment. */
  supplied(key: string): { value: string; where: string } | undefined;
  /** Whether `--replace-keys` names the key: its saved value is replaced by the supplied one. */
  replaces(key: string): boolean;
  /** How a flag is written in a message: `--ios free|paid|skip`. */
  usage(name: string): string;
};

/** A flag's value cannot be used. The run stops before anything else happens (exit code 2). */
export class FlagRefused extends Error {}

/** The run needs an answer, a key or the owner and nobody can give it (exit code 3). */
export class NeedsAnswer extends Error {}

/** Nobody is at the keyboard to answer: `--yes`, or standard input is not a terminal. */
export const unattended = (io: r<Io>) =>
  io.auto !== undefined && (io.auto.yes || !io.auto.interactive);

/** The input ended before a question was answered. */
class InputEnded extends Error {
  constructor() {
    super("the input ended before every question was answered");
  }
}

/** The terminal: standard input and output, with echo muted while a secret is typed. */
export function terminalIo(): Io {
  let muted = false;
  const output = new Writable({
    write(chunk: string, _encoding, done: () => void) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
    decodeStrings: false,
  });
  const lines = createInterface({
    input: process.stdin,
    output,
    terminal: process.stdin.isTTY,
  });
  // Ctrl+C stops at once; the answers given so far are already saved. An input that ends (a pipe) stops a question.
  lines.on("SIGINT", () => {
    process.stdout.write("\nstopped\n");
    process.exit(130);
  });
  const ended = new AbortController();
  lines.on("close", () => ended.abort());
  return {
    print: (line) => console.log(line),
    async ask(question, hidden) {
      process.stdout.write(question);
      muted = hidden;
      try {
        return (await lines.question("", { signal: ended.signal })).trim();
      } catch (error) {
        if (ended.signal.aborted) throw new InputEnded();
        throw error;
      } finally {
        muted = false;
        if (hidden) process.stdout.write("\n");
      }
    },
    close: () => lines.close(),
  };
}

const bold = (text: string) => `\u001b[1m${text}\u001b[0m`;
const dim = (text: string) => `\u001b[2m${text}\u001b[0m`;

/** Marks a line as passed, failed or needing attention. */
export const mark = {
  ok: (text: string) => `  \u001b[32m✓\u001b[0m ${text}`,
  bad: (text: string) => `  \u001b[31m✗\u001b[0m ${text}`,
  warn: (text: string) => `  \u001b[33m!\u001b[0m ${text}`,
  info: (text: string) => `  ${dim("·")} ${text}`,
};

/** A section heading: `Step 3 of 9 — Names`. */
export function heading(io: r<Io>, text: string) {
  io.print(`\n${bold(text)}\n${"─".repeat(Math.min(text.length, 72))}`);
}

/** Numbered instructions, one per line, indented under a title. */
export function instructions(
  io: r<Io>,
  title: string,
  steps: readonly string[],
) {
  io.print(`\n  ${bold(title)}`);
  steps.forEach((step, index) => io.print(`   ${index + 1}. ${step}`));
}

export type Choice<T extends string> = { value: T; label: string };

/** Prints the answer a flag or `--yes` gave, so the log reads like the conversation. */
export function announce(
  io: r<Io>,
  question: string,
  answer: string,
  from: string,
) {
  io.print(`  ${question} → ${answer}  ${dim(`(${from})`)}`);
}

type Source =
  | { kind: "flag"; value: string | boolean; from: string }
  | { kind: "default"; from: string }
  | { kind: "ask" };

/**
 * Who answers a question: its flag, `--yes` (the default), or the person at the keyboard. When nobody can be asked and
 * neither answers, the run stops and names the flag that would have.
 */
function sourceOf(
  io: r<Io>,
  question: string,
  flag: string | undefined,
  fallback: string | undefined,
): Source {
  const auto = io.auto;
  if (auto === undefined) return { kind: "ask" };
  const given = flag === undefined ? undefined : auto.flag(flag);
  if (flag !== undefined && given !== undefined)
    return { kind: "flag", value: given, from: `--${flag}` };
  if (!unattended(io)) return { kind: "ask" };
  if (auto.yes && fallback !== undefined)
    return { kind: "default", from: "--yes: the default" };
  const how =
    flag === undefined
      ? "no flag answers it"
      : `answer it with ${auto.usage(flag)}`;
  const instead =
    fallback !== undefined && !auto.yes
      ? `, or pass --yes to take the default (${fallback === "" ? "none" : fallback})`
      : "";
  throw new NeedsAnswer(
    `a question needs an answer and nobody can be asked: ${question.trim()} — ${how}${instead}`,
  );
}

/** One of `choices`, by number; Enter picks the default. A `flag` names the value instead. */
export async function choose<T extends string>(
  io: r<Io>,
  question: string,
  choices: readonly Readonly<Choice<T>>[],
  fallback: T,
  flag?: string,
): Promise<T> {
  const source = sourceOf(io, question, flag, fallback);
  if (source.kind !== "ask") {
    const picked =
      source.kind === "default"
        ? fallback
        : choices.find((choice) => choice.value === source.value)?.value;
    if (picked === undefined)
      throw new FlagRefused(
        `${source.from} ${String(source.kind === "flag" ? source.value : "")} is not one of: ${choices.map((choice) => choice.value).join(", ")}`,
      );
    announce(io, question, picked, source.from);
    return picked;
  }
  io.print(`\n  ${question}`);
  choices.forEach((choice, index) =>
    io.print(
      `   ${index + 1}) ${choice.label}${choice.value === fallback ? dim("  (default)") : ""}`,
    ),
  );
  for (;;) {
    const answer = await io.ask(`  Choose 1-${choices.length}: `, false);
    if (answer === "") return fallback;
    const picked = choices[Number(answer) - 1];
    if (picked !== undefined && /^\d+$/.test(answer)) return picked.value;
    io.print(mark.bad(`type a number from 1 to ${choices.length}`));
  }
}

/** Yes or no; Enter gives the default. A yes/no `flag` gives it too. */
export async function confirm(
  io: r<Io>,
  question: string,
  fallback: boolean,
  flag?: string,
): Promise<boolean> {
  const source = sourceOf(io, question, flag, fallback ? "yes" : "no");
  if (source.kind !== "ask") {
    const answer = source.kind === "default" ? fallback : source.value === true;
    announce(io, question, answer ? "yes" : "no", source.from);
    return answer;
  }
  for (;;) {
    const answer = (
      await io.ask(`  ${question} ${fallback ? "[Y/n]" : "[y/N]"} `, false)
    ).toLowerCase();
    if (answer === "") return fallback;
    if (["y", "yes"].includes(answer)) return true;
    if (["n", "no"].includes(answer)) return false;
    io.print(mark.bad("type y or n"));
  }
}

export type TextOptions = {
  /** What Enter gives; undefined makes an answer required. */
  fallback?: string;
  /** Why the answer cannot be used, or undefined when it can. */
  problem?: (answer: string) => string | undefined;
  hidden?: boolean;
  /** The flag that gives the answer without asking. */
  flag?: string;
};

/** The answer a flag or `--yes` gives to a text question, held to the rule a typed answer is. */
function textFrom(
  io: r<Io>,
  question: string,
  options: r<TextOptions>,
  source: r<Exclude<Source, { kind: "ask" }>>,
): string {
  const answer =
    source.kind === "default" ? (options.fallback ?? "") : String(source.value);
  if (answer === "" && options.fallback === undefined)
    throw new FlagRefused(`${source.from}: needs a value`);
  const problem = answer === "" ? undefined : options.problem?.(answer);
  if (problem !== undefined)
    throw new FlagRefused(`${source.from} ${answer}: ${problem}`);
  announce(
    io,
    question,
    answer === "" ? "(nothing)" : options.hidden === true ? "(hidden)" : answer,
    source.from,
  );
  return answer;
}

/** A line of text, asked again until `problem` accepts it. */
export async function text(
  io: r<Io>,
  question: string,
  options: r<TextOptions> = {},
): Promise<string> {
  const source = sourceOf(io, question, options.flag, options.fallback);
  if (source.kind !== "ask") return textFrom(io, question, options, source);
  const shown =
    options.fallback === undefined || options.fallback === ""
      ? ""
      : dim(` [${options.fallback}]`);
  for (;;) {
    const typed = await io.ask(
      `  ${question}${shown}: `,
      options.hidden === true,
    );
    const answer = typed === "" ? (options.fallback ?? "") : typed;
    if (answer === "" && options.fallback === undefined) {
      io.print(mark.bad("an answer is needed"));
      continue;
    }
    const problem = answer === "" ? undefined : options.problem?.(answer);
    if (problem === undefined) return answer;
    io.print(mark.bad(problem));
  }
}

/**
 * Waits for Enter, after the person has done something outside this program. A run nobody can answer does not wait:
 * it stops, and the person does the steps printed above and runs the same command again.
 */
export async function pause(io: r<Io>, message: string): Promise<void> {
  if (unattended(io))
    throw new NeedsAnswer(
      `${message}: this needs you, and nobody can be asked. Do the steps above, then run the same command again`,
    );
  await io.ask(`  ${message} — press Enter to continue `, false);
}
