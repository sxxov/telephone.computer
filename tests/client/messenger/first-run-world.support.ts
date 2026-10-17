import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  buildDeviceBinary,
  Device,
  type HistoryPlan,
} from "../../support/first-run/device";
import { FirstRunStack } from "../../support/first-run/stack";
import { createRun, type StepClock } from "../../support/first-run/steps";
import { makeTempDir } from "../../support/tmp";
import { App } from "./first-run-app.support";
import { Shell } from "./first-run-shell.support";

// One first run's world: the stack, one phone (its app and its messenger core), and the run that keeps the
// steps. A scenario builds it, drives the steps and calls `stop`; the fault hooks a later card needs are
// here and in faults.ts: `restartRuntime` and `restartApp` kill the runtime or the whole app with SIGKILL
// and bring it back on the same data, `world.stack` kills the API and takes routes and the network away
// (stack.ts, proxy.ts), `world.app.seedStaleSession` leaves a session the API does not know, and the
// device's phone ends WhatsApp's network or sends it a message.

/** The WhatsApp account of the phone: a Malaysian number, as the owner's. */
export const ACCOUNT = "60123456890";
/** The first sync of a heavy account: 300 conversations and 50,000 messages, in ten payloads. */
export const FIRST_SYNC: HistoryPlan = {
  conversations: 300,
  messages: 50_000,
  payloads: 10,
  seed: 1,
};

export class World {
  readonly root: string;
  readonly run: ReturnType<typeof createRun>;
  stack!: FirstRunStack;
  app!: App;
  device!: Device;
  shell!: Shell;
  readonly #binary: string;
  readonly #dirs: { readonly app: string; readonly device: string };
  #generation = 1;

  private constructor(
    root: string,
    binary: string,
    clock: StepClock | undefined,
  ) {
    this.root = root;
    this.#binary = binary;
    this.#dirs = { app: join(root, "app"), device: join(root, "device") };
    this.run = createRun(clock);
  }

  static async start(clock?: StepClock): Promise<World> {
    const root = await makeTempDir("first-run-");
    const world = new World(root, await buildDeviceBinary(root), clock);
    world.stack = await FirstRunStack.start(join(root, "stack"));
    world.app = await App.create(world.stack, world.#dirs.app);
    world.device = await Device.start(
      world.#binary,
      world.#dirs.device,
      ACCOUNT,
      1,
    );
    world.shell = new Shell(world.app, world.device);
    return world;
  }

  async #openDevice(): Promise<void> {
    this.#generation += 1;
    this.device = await Device.start(
      this.#binary,
      this.#dirs.device,
      ACCOUNT,
      this.#generation,
    );
    this.shell = new Shell(this.app, this.device);
    await this.shell.signedIn();
  }

  /** Kills the messenger core with SIGKILL and starts it on the same directory; the app stays. */
  async restartRuntime(): Promise<void> {
    this.shell.stop();
    await this.device.kill();
    await this.#openDevice();
  }

  /** Kills the whole app, the runtime with it, and starts it again on its keychain, installation id and databases. */
  async restartApp(): Promise<void> {
    this.shell.stop();
    await this.device.kill();
    await this.app.close();
    this.app = await App.create(this.stack, this.#dirs.app);
    await this.#openDevice();
  }

  async stop(): Promise<void> {
    this.shell.stop();
    await this.device.stop().catch(() => undefined);
    await this.app.close().catch(() => undefined);
    await this.stack.stop();
    rmSync(this.root, { recursive: true, force: true });
  }
}
