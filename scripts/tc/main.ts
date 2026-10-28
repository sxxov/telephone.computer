import { COMMANDS, TOP } from "./help";
import { splitCommon, UsageError, type Ctx, type Flags } from "./cli";
import { backlog, prune } from "./commands/tools";
import { devices } from "./commands/devices";
import { down } from "./commands/down";
import { gate } from "./commands/gate";
import { merge } from "./commands/merge";
import { look, rec, recAll } from "./commands/rec";
import { stack } from "./commands/stack";
import { up } from "./commands/up";

type Command = (ctx: r<Ctx>, args: readonly string[]) => Promise<number>;

const RUN: Record<string, Command> = {
  up,
  down,
  rec,
  "rec-all": recAll,
  look,
  devices,
  gate,
  merge,
  stack,
  prune,
  backlog,
};

/** What `tc --help`, `tc <command> --help` and `tc help <command>` print; a bare `tc` prints it too, as a usage error. */
function helpText(name: string | undefined): string {
  return (name === undefined ? TOP : (COMMANDS[name] ?? TOP)).trimEnd();
}

/** The dev CLI: returns the exit code (0 ok, 2 usage, otherwise the wrapped command's). */
export async function main(
  argv: readonly string[],
  make: r<(flags: r<Flags>) => Ctx>,
): Promise<number> {
  const { flags, rest } = splitCommon(argv);
  const ctx = make(flags);
  const [first, ...args] = rest;
  const name = first === "help" ? args.shift() : first;
  if (flags.help || first === "help") {
    ctx.out(helpText(name));
    return 0;
  }
  if (name === undefined) {
    ctx.err(helpText(name));
    return 2;
  }
  const command = Object.hasOwn(RUN, name) ? RUN[name] : undefined;
  if (command === undefined) {
    ctx.err(
      `tc: unknown command "${name}" (commands: ${Object.keys(RUN).join(", ")}; tc --help)`,
    );
    return 2;
  }
  try {
    return await command(ctx, args);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    ctx.err(error.message);
    return 2;
  }
}
