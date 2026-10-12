import { RegisterDeviceResult } from "@common/contracts/http/devices";
import {
  AcquireUploadLockResult,
  ReleaseUploadLockResult,
  RenewUploadLockResult,
} from "@common/contracts/http/upload-locks";
import { CLUSTER_PASSWORD, type ClusterUser } from "./two-replica-auth";
import {
  delivered,
  expectStatus,
  readContract,
  unexpectedLoss,
  type LoadDriver,
  type Outcome,
  type PhaseKill,
} from "./two-replica-ops";

type Device = { deviceId: string; request: ClusterUser["request"] };
export type LockRace = {
  user: ClusterUser;
  chatKey: string;
  devices: Device[];
};
export type LockEvent = {
  userId: string;
  chatKey: string;
  deviceId: string;
  kind: "granted" | "renewed" | "released";
  generation: number;
  at: number;
  expiresAt: number;
};
type Acquired =
  | { kind: "granted"; generation: number; expiresAt: number }
  | { kind: "chat_upload_locked"; expiresAt: number };

async function register(device: r<ClusterUser["request"]>, id: string) {
  const response = delivered(
    await device("/v2/devices", { body: { installationId: id } }),
    "register device",
  );
  const result = await readContract(
    response,
    201,
    "register device",
    RegisterDeviceResult,
  );
  if (result.kind !== "registered")
    throw new Error("Device was not registered");
  return result.deviceId;
}

// Each lock user signs in on a second installation; both sessions register a device.
export async function registerDevices(
  driver: r<LoadDriver>,
  users: readonly ClusterUser[],
) {
  const devices = new Map<string, Device[]>();
  await driver.phase(users, undefined, async (user) => {
    const second = driver.cluster.session();
    await driver.write({
      name: "sign_in_second_device",
      send: () =>
        second("/api/auth/sign-in/email", {
          body: { email: user.email, password: CLUSTER_PASSWORD },
        }),
      accept: async (response) => {
        await expectStatus(response, 200, "sign_in_second_device");
      },
      probe: unexpectedLoss("sign_in_second_device"),
      busy: "repeat",
    });
    devices.set(user.userId, [
      {
        deviceId: await register(user.request, `cluster-${user.index}-a`),
        request: user.request,
      },
      {
        deviceId: await register(second, `cluster-${user.index}-b`),
        request: second,
      },
    ]);
  });
  return devices;
}

function lockPath(chatKey: string) {
  return `/v2/chats/${chatKey}/upload-lock`;
}

async function acquire(
  driver: r<LoadDriver>,
  device: r<Device>,
  chatKey: string,
  killAt: number | undefined,
  generation: number,
): Promise<Acquired> {
  return driver.write(
    {
      name: "acquire_lock",
      send: (point) =>
        device.request(lockPath(chatKey), {
          method: "POST",
          ...(point === undefined ? {} : { killAt: point }),
        }),
      accept: async (response) => {
        const result = await readContract(
          response,
          undefined,
          "upload lock",
          AcquireUploadLockResult,
        );
        if (result.kind === "granted" || result.kind === "chat_upload_locked")
          return result;
        throw new Error(`Lock acquisition refused: ${result.kind}`);
      },
      // The device holds the lock only if renewing the next generation succeeds.
      probe: async (): Promise<Outcome<Acquired>> => {
        const renewed = await readContract(
          delivered(
            await device.request(lockPath(chatKey), {
              body: { generation },
              method: "PUT",
            }),
            "renew probe",
          ),
          undefined,
          "upload lock",
          RenewUploadLockResult,
        );
        if (renewed.kind === "lost") return { kind: "not_happened" };
        if (renewed.kind !== "ok") throw new Error("Lock probe refused");
        return {
          kind: "happened",
          value: { kind: "granted", generation, expiresAt: renewed.expiresAt },
        };
      },
    },
    killAt,
  );
}

async function change(
  device: r<Device>,
  chatKey: string,
  generation: number,
  method: "PUT" | "DELETE",
) {
  const response = delivered(
    await device.request(lockPath(chatKey), { body: { generation }, method }),
    "change lock",
  );
  return method === "PUT"
    ? readContract(response, undefined, "upload lock", RenewUploadLockResult)
    : readContract(response, undefined, "upload lock", ReleaseUploadLockResult);
}

// Both devices race for every chat. The loser is refused until the winner's lease expires,
// the winner cannot renew after expiry, and the loser takes over at exactly that time.
export async function contendLocks(
  driver: r<LoadDriver>,
  races: readonly LockRace[],
  kill: PhaseKill,
) {
  const events: LockEvent[] = [];
  const outcomes = new Map<LockRace, Acquired[]>();
  const attempts = races.flatMap((race) =>
    race.devices.map((device) => ({ race, device })),
  );
  const startedAt = driver.cluster.now;
  await driver.phase(attempts, kill, async ({ race, device }, killAt) => {
    const result = await acquire(driver, device, race.chatKey, killAt, 1);
    outcomes.set(race, [...(outcomes.get(race) ?? []), result]);
    if (result.kind === "granted")
      events.push({
        userId: race.user.userId,
        chatKey: race.chatKey,
        deviceId: device.deviceId,
        kind: "granted",
        generation: result.generation,
        at: startedAt,
        expiresAt: result.expiresAt,
      });
  });
  const winners = races.map((race) => {
    const results = outcomes.get(race) ?? [];
    const granted = results.filter((result) => result.kind === "granted");
    if (granted.length !== 1 || results.length !== 2)
      throw new Error("A contended lock was not granted exactly once");
    const winner = race.devices[results.indexOf(granted[0]!)]!;
    return { race, winner, expiresAt: granted[0]!.expiresAt };
  });
  return { events, winners };
}

export async function expireLocks(
  driver: r<LoadDriver>,
  contended: r<Awaited<ReturnType<typeof contendLocks>>>,
) {
  const { winners } = contended;
  const events: LockEvent[] = [...contended.events];
  const expiresAt = Math.max(...winners.map((winner) => winner.expiresAt));
  if (winners.some((winner) => winner.expiresAt !== expiresAt))
    throw new Error("Races started at one clock time expire together");
  await driver.cluster.tick(expiresAt - 1);
  await driver.phase(winners, undefined, async ({ race, winner }) => {
    const loser = race.devices.find((device) => device !== winner)!;
    const held = await acquire(driver, loser, race.chatKey, undefined, 2);
    if (held.kind !== "chat_upload_locked" || held.expiresAt !== expiresAt)
      throw new Error("A lock was taken before it expired");
  });
  await driver.cluster.tick(expiresAt);
  await driver.phase(winners, undefined, async ({ race, winner }) => {
    const renewed = await change(winner, race.chatKey, 1, "PUT");
    if (renewed.kind !== "lost")
      throw new Error("An expired lock was renewed past its expiry");
    const loser = race.devices.find((device) => device !== winner)!;
    const taken = await acquire(driver, loser, race.chatKey, undefined, 2);
    if (taken.kind !== "granted" || taken.generation !== 2)
      throw new Error("An expired lock was not taken over");
    events.push({
      userId: race.user.userId,
      chatKey: race.chatKey,
      deviceId: loser.deviceId,
      kind: "granted",
      generation: 2,
      at: expiresAt,
      expiresAt: taken.expiresAt,
    });
    const released = await change(loser, race.chatKey, 2, "DELETE");
    if (released.kind !== "ok") throw new Error("A held lock was not released");
    events.push({
      userId: race.user.userId,
      chatKey: race.chatKey,
      deviceId: loser.deviceId,
      kind: "released",
      generation: 2,
      at: expiresAt,
      expiresAt,
    });
  });
  return events;
}
