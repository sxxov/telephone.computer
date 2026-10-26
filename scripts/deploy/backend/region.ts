import { checkMachinesInRegion, listMachines } from "./checks";
import { flyMachineClone, flyMachineDestroy } from "./commands";
import { guardName } from "./names";
import type { Deps } from "./steps";

// `fly deploy` updates an app's machines where they are, so changing the region in a config moves nothing. This step
// moves an app whose machines run outside the environment's region without taking it down: the same number start in the
// region as copies of the ones outside, it waits until they pass their checks, and only then destroys the ones outside.
// Each action looks at what the account holds now, so a rerun after any interruption carries on from there, and a
// second run with every machine in the region does nothing.

/** What a dry run prints for a machine it has not listed. */
const SOME_MACHINE = "<machine>";

/**
 * Moves the standing machines of `app` into the environment's region. `count` is the number of machines the app keeps;
 * an app that has fewer is moved as it is (the scale step that follows tops it up).
 */
export async function moveToRegion(d: r<Deps>, app: string, count: number) {
  const { env } = d.settings;
  guardName(env, app);
  const machines = await listMachines(d, app);
  if (machines === undefined) {
    await d.x.run(flyMachineClone(app, SOME_MACHINE, env.region));
    await d.x.run(flyMachineDestroy(app, SOME_MACHINE));
    return;
  }
  const outside = machines.filter((machine) => machine.region !== env.region);
  if (outside.length === 0)
    return d.x.note(`${app} runs only in ${env.region}`);
  const inside = machines.length - outside.length;
  const copies = outside.slice(0, Math.max(0, count - inside));
  for (const machine of copies)
    await d.x.run(flyMachineClone(app, machine.id, env.region));
  // The old machines serve until their copies are healthy: a failed wait stops here with nothing destroyed.
  await checkMachinesInRegion(d, app, inside + copies.length);
  for (const machine of outside)
    await d.x.run(flyMachineDestroy(app, machine.id));
}
