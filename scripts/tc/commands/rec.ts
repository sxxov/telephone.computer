import { join } from "node:path";
import { LOOKS, PLATFORMS, toolEnv } from "../config";
import { execute, oneOf, passOne, usageError, type Ctx } from "../cli";
import type { RunSpec } from "../host";

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function booked(ctx: r<Ctx>, platform: string): boolean {
  return (ctx.env.TC_BOOKED ?? "").split(",").includes(platform);
}

function checkName(command: string, name: string | undefined): string {
  if (name === undefined)
    throw usageError(command, "pass <name> (the files are named after it)");
  if (!NAME.test(name))
    throw usageError(
      command,
      `<name> "${name}" must be letters, digits, . _ - only`,
    );
  return name;
}

function spec(ctx: r<Ctx>, argv: readonly string[]): RunSpec {
  return { argv, env: toolEnv(ctx.config) };
}

/** One capture: books the platform's device (unless a `tc devices book` already holds it), then runs rec.sh. */
export async function rec(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const [platformArg, lookArg, nameArg, route, ...rest] = args;
  const platform = oneOf("rec", "<platform>", platformArg, PLATFORMS);
  const look = oneOf("rec", "<look>", lookArg, LOOKS);
  const name = checkName("rec", nameArg);
  if (route === undefined)
    throw usageError(
      "rec",
      "pass <route-or-url> (a route like chats, a full link, or - for the screen as it is)",
    );
  const sh = ctx.config.shDir;
  const recArgv = [
    "bash",
    join(sh, "rec.sh"),
    platform,
    look,
    name,
    route,
    ...rest,
  ];
  const argv = booked(ctx, platform)
    ? recArgv
    : ["bash", join(sh, "device.sh"), platform, ...recArgv];
  return (await execute(ctx, spec(ctx, argv))).code;
}

/** A still: `tc look <platform> <look> [<name>] <route> [rec options]`. */
export async function look(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const [platformArg, lookArg, ...tail] = args;
  oneOf("look", "<platform>", platformArg, PLATFORMS);
  oneOf("look", "<look>", lookArg, LOOKS);
  const positional = tail.findIndex((arg) => arg.startsWith("--"));
  const given = positional === -1 ? tail : tail.slice(0, positional);
  const options = positional === -1 ? [] : tail.slice(positional);
  if (given.length > 2)
    throw usageError(
      "look",
      `too many arguments before the options: ${given.join(" ")} (use <name> <route>)`,
    );
  if (given.length === 0)
    throw passOne("look", "<route>", [
      "chats",
      "settings",
      "ui-catalogue/<slug>",
      "-",
    ]);
  const [name, route] =
    given.length === 1
      ? [
          `${platformArg}-${lookArg}-${given[0]!.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "screen"}`,
          given[0]!,
        ]
      : [given[0], given[1]];
  return rec(ctx, [
    platformArg!,
    lookArg!,
    name!,
    route!,
    "--still",
    ...options,
  ]);
}

/** The same capture on both platforms in both looks; the script books each platform itself. */
export async function recAll(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const [nameArg, route, ...rest] = args;
  const name = checkName("rec-all", nameArg);
  if (route === undefined)
    throw usageError("rec-all", "pass <route-or-url> after <name>");
  const argv = [
    "bash",
    join(ctx.config.shDir, "rec-all.sh"),
    name,
    route,
    ...rest,
  ];
  return (await execute(ctx, spec(ctx, argv))).code;
}
