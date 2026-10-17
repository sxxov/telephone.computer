import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import {
  runSync,
  type SyncStart,
} from "../../../packages/client/messenger/src/features/sync/start";

// The sync service starts for every open connector, linked or not (C131),
// once the installation id exists.

const open = (network: LocalConnection["network"]): LocalConnection => ({
  version: 1,
  network,
  connectionId: `${network}-connection`,
  generation: `${network}-generation`,
});
// Every network the phone opens, with no chat app linked on any of them.
const connections = [
  open("whatsapp"),
  open("facebook_messenger"),
  open("instagram"),
];

function harness(failures: { installation?: Error; start?: string } = {}) {
  const log: string[] = [];
  const errors: unknown[] = [];
  const start: SyncStart = {
    runtime: {
      startSync: async (network, origin, appVersion) => {
        log.push(`start ${network} ${origin} ${appVersion}`);
        if (failures.start === network) throw new Error("start refused");
      },
      stopSync: async (network) => {
        log.push(`stop ${network}`);
      },
    },
    installationId: async () => {
      log.push("installation");
      if (failures.installation !== undefined) throw failures.installation;
      return "id";
    },
    origin: "https://api.test",
    appVersion: "1.2.3",
    report: (error) => errors.push(error),
  };
  return { start, log, errors };
}

test("a signed-in phone starts every open connector's service, with no account linked, after the installation id exists", async () => {
  const { start, log, errors } = harness();
  await runSync(start, connections, true, new AbortController().signal);
  expect(log).toEqual([
    "installation",
    "start whatsapp https://api.test 1.2.3",
    "start facebook_messenger https://api.test 1.2.3",
    "start instagram https://api.test 1.2.3",
  ]);
  expect(errors).toEqual([]);
});

test("signing out stops every open connector's service and never creates the installation id", async () => {
  const { start, log } = harness();
  await runSync(start, connections, false, new AbortController().signal);
  expect(log).toEqual([
    "stop whatsapp",
    "stop facebook_messenger",
    "stop instagram",
  ]);
});

test("a keychain that cannot give the installation id starts nothing and reports why", async () => {
  const failure = new Error("Protected installation storage unavailable");
  const { start, log, errors } = harness({ installation: failure });
  await runSync(start, connections, true, new AbortController().signal);
  expect(log).toEqual(["installation"]);
  expect(errors).toEqual([failure]);
});

test("one service that does not start is reported and the others still start", async () => {
  const { start, log, errors } = harness({ start: "facebook_messenger" });
  await runSync(start, connections, true, new AbortController().signal);
  expect(log.filter((line) => line.startsWith("start"))).toHaveLength(3);
  expect(errors).toHaveLength(1);
});

test("a start overtaken while the keychain answered does not start the service", async () => {
  const { start, log } = harness();
  const abort = new AbortController();
  const answering = runSync(start, connections, true, abort.signal);
  abort.abort();
  await answering;
  expect(log).toEqual(["installation"]);
});

test("a phone with no connector open yet starts nothing", async () => {
  const { start, log } = harness();
  await runSync(start, [], true, new AbortController().signal);
  expect(log).toEqual(["installation"]);
});
