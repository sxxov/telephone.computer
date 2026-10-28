import { rmSync } from "node:fs";
import {
  readDevicesWithin,
  revokeDevice,
} from "../../../packages/client/messenger/src/features/account/devices";
import { route } from "../../../packages/client/messenger/src/api/routes";
import {
  RegisterDevice,
  RegisterDeviceResult,
} from "@common/contracts/http/devices";
import type { RouteFaultKind } from "../../support/first-run/proxy";
import { makeTempDir } from "../../support/tmp";
import { App } from "./first-run-app.support";
import type { World } from "./first-run-world.support";

// The fault-injection API of the first-run scenario. A card that fixes a first-run fault adds its case by
// naming a step and a fault, then asserting the outcome the fix gives:
//
//   world.run.at("history_received", "after", () => killRuntime(world));
//   failRoute(world, "^PUT /v2/chats$", 3, { status: 503 });
//
// Every fault is a function of the world, so a case can run it at a step (`run.at`) or at any point of its own
// script. Nothing here is a production hook: the runtime and the API are killed from outside with SIGKILL, the
// network is broken in the proxy between them (proxy.ts) and in the phone's WhatsApp server (the device), and
// the app's keychain and the API's device list are changed through the app's and the API's own routes.

/** Kills the messenger core with SIGKILL and starts it again on the same data; the app keeps running. */
export const killRuntime = (world: r<World>) => world.restartRuntime();

/** Kills the whole app, the runtime with it, and starts it again on its stored state. */
export const killApp = (world: r<World>) => world.restartApp();

/** kill -9 of the API and a start on the same ports and databases; `downMs` is how long it stays dead. */
export async function killApi(world: r<World>, downMs = 0): Promise<void> {
  await world.stack.killApi();
  if (downMs > 0) await Bun.sleep(downMs);
  await world.stack.startApi();
}

/** Fails the next `times` requests whose "METHOD /path" matches: a status answers at once, "hang" never. */
export function failRoute(
  world: r<World>,
  pattern: string,
  times: number,
  kind: r<RouteFaultKind>,
): void {
  world.stack.faults.failRoute(
    pattern,
    times,
    kind === "hang" ? kind : { ...kind },
  );
}

/** The push capability is refused until the fault is cleared: the relay is unreachable for this phone. */
export function refusePush(world: r<World>): void {
  world.stack.faults.failRoute(
    "^POST /v2/devices/push-capability$",
    Number.POSITIVE_INFINITY,
    { status: 503 },
  );
}

/** The network gone, between the phone and the API and between the phone and WhatsApp. */
export async function networkAway(world: r<World>): Promise<void> {
  world.stack.faults.networkDown();
  await world.device.offline(true);
}

/** The network back, on both. */
export async function networkBack(world: r<World>): Promise<void> {
  world.stack.faults.networkUp();
  await world.device.offline(false);
}

/** Leaves a session in the keychain that the API does not know, as an earlier install did. */
export const staleSession = (world: r<World>) => world.app.seedStaleSession();

/**
 * Revokes this phone's device from another phone of the same account: a second app signs in as the same
 * user, registers its own device and revokes the first through the app's own route.
 */
export async function revokeThisDevice(world: r<World>): Promise<void> {
  const directory = await makeTempDir("first-run-other-phone-");
  const other = await App.create(world.stack, directory);
  try {
    const outcome = await other.signIn();
    if (outcome.kind !== "done") throw new Error(`sign-in ${outcome.kind}`);
    // The other phone is a device of the account, registered with the API's own route.
    const registered = await other.client.call(
      route("POST", "/v2/devices", RegisterDevice, RegisterDeviceResult),
      { installationId: await other.installation.read() },
    );
    if (registered.kind !== "response" || registered.body.kind !== "registered")
      throw new Error(`registration ${registered.kind}`);
    const page = await readDevicesWithin(other.client, null);
    const mine = page.items.filter((device) => !device.current);
    if (mine.length !== 1)
      throw new Error(`${String(mine.length)} other devices`);
    const answer = await revokeDevice(other.client, mine[0]!, {
      forgetSession: async () => undefined,
      forgetInstallation: async () => undefined,
    });
    if (answer !== "revoked") throw new Error(`revocation ${answer}`);
  } finally {
    await other.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
