import { join } from "node:path";
import { PLATFORMS, toolEnv } from "../config";
import { execute, oneOf, passOne, usageError, type Ctx } from "../cli";

/** `tc devices [status | book <platform> -- <command>]`: one lock per platform, released when the command exits. */
export async function devices(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const [sub = "status", ...rest] = args;
  const deviceSh = join(ctx.config.shDir, "device.sh");
  const env = toolEnv(ctx.config);
  if (sub === "status") {
    if (rest.length > 0)
      throw usageError("devices", "status takes no arguments");
    let worst = 0;
    for (const platform of PLATFORMS) {
      // Reading the lock changes nothing, so it runs under --dry-run too.
      const result = await ctx.host.run({
        argv: ["bash", deviceSh, platform, "--status"],
        env,
        capture: true,
      });
      ctx.out(`${platform}: ${result.stdout.trim() || "free"}`);
      worst = Math.max(worst, result.code);
    }
    return worst;
  }
  if (sub !== "book")
    throw passOne("devices", "a subcommand", [
      "status",
      "book <platform> -- <command>",
    ]);
  const platform = oneOf("devices book", "<platform>", rest[0], PLATFORMS);
  const dash = rest.indexOf("--");
  const command = dash === -1 ? [] : rest.slice(dash + 1);
  if (command.length === 0)
    throw usageError(
      "devices book",
      `pass -- and the command to run holding the ${platform} device (tc devices book ${platform} -- bun tc rec …)`,
    );
  return (
    await execute(ctx, { argv: ["bash", deviceSh, platform, ...command], env })
  ).code;
}
