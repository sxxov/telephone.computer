import type { DeployArgs } from "./args";
import { createRunner, type Spawn } from "./exec";
import { secretValues } from "./secrets";
import type { Deps } from "./steps";
import { planSteps } from "./targets";

export type RunOptions = {
  args: DeployArgs;
  spawn: Spawn;
  http: Deps["http"];
  sleep?: Deps["sleep"];
  print: (line: string) => void;
};

/**
 * Runs the plan, stopping at the first step that fails. Returns the exit code: 0 when every step passed, 1 otherwise.
 * A dry run prints every command the steps could run and runs none.
 */
export async function runDeploy(options: r<RunOptions>): Promise<number> {
  const { args, print } = options;
  const { settings } = args;
  const { env } = settings;
  const x = createRunner({
    dryRun: args.dryRun,
    env,
    repo: settings.repo,
    spawn: options.spawn,
    print,
    secrets: () => secretValues(settings.secretsDir),
  });
  const deps: Deps = {
    x,
    settings,
    http: options.http,
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  };
  const steps = planSteps(env, args.only);
  print(
    args.dryRun
      ? "DRY RUN: nothing below is run. Steps skip what is already done when they do run, so this lists every command that might."
      : `Deploying ${args.only ?? "relay, workers and api"} to ${env.kind}.`,
  );
  print(
    `apps: ${Object.values(env.apps).join(", ")}\ndatabases: ${Object.values(env.databases).join(", ")}`,
  );
  try {
    for (const [index, step] of steps.entries()) {
      x.heading(
        `step ${index + 1}/${steps.length} ${step.name}: ${step.summary}`,
      );
      await step.run(deps);
    }
  } catch (error) {
    print(
      `\nstopped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  } finally {
    x.dispose();
  }
  print(args.dryRun ? "\ndry run complete" : "\nall steps passed");
  return 0;
}
