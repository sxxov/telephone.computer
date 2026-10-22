import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

// The interactive deploy's conversation with the person at the keyboard. Every question has a default that Enter
// accepts, every answer is checked and asked again until it is valid, and a secret is typed without being echoed.
// Tests drive the same functions through a scripted `Io`.

export type Io = {
  print(line: string): void;
  /** One line typed by the person. A hidden answer is not echoed: it is a secret. */
  ask(question: string, hidden: boolean): Promise<string>;
  close(): void;
};

/** The input ended before a question was answered. */
export class InputEnded extends Error {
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

/** One of `choices`, by number; Enter picks the default. */
export async function choose<T extends string>(
  io: r<Io>,
  question: string,
  choices: readonly Readonly<Choice<T>>[],
  fallback: T,
): Promise<T> {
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

/** Yes or no; Enter gives the default. */
export async function confirm(
  io: r<Io>,
  question: string,
  fallback: boolean,
): Promise<boolean> {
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
};

/** A line of text, asked again until `problem` accepts it. */
export async function text(
  io: r<Io>,
  question: string,
  options: r<TextOptions> = {},
): Promise<string> {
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

/** Waits for Enter, after the person has done something outside this program. */
export async function pause(io: r<Io>, message: string): Promise<void> {
  await io.ask(`  ${message} — press Enter to continue `, false);
}
