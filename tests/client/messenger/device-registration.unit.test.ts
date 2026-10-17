import { expect, test } from "bun:test";
import { registerDeviceAtStart } from "../../../packages/client/messenger/src/features/sync/device-registration";
import { scriptedClient } from "./api.support";

const route = (answer: r<{ status: number; body: unknown }>) =>
  scriptedClient(() => Response.json(answer.body, { status: answer.status }));

function installation(ids: readonly string[]) {
  let forgotten = 0;
  return {
    forgotten: () => forgotten,
    read: async () => ids[Math.min(forgotten, ids.length - 1)]!,
    forget: async () => {
      forgotten += 1;
    },
  };
}

test("the app registers this phone at start with no chat, then tells the sync and push", async () => {
  const api = route({
    status: 201,
    body: { kind: "registered", deviceId: "device-1" },
  });
  const heard: number[] = [];
  const reported: unknown[] = [];
  const result = await registerDeviceAtStart(
    api.client,
    { ...installation(["phone"]), model: "Pixel 8" },
    () => heard.push(api.sent.length),
    (error) => reported.push(error),
  );
  expect(result).toBe("registered");
  // One request, and the hint after it.
  expect(api.sent.map((request) => `${request.method} ${request.url}`)).toEqual(
    ["POST https://api.example.test/v2/devices"],
  );
  expect(JSON.parse(api.sent[0]!.body!)).toEqual({
    installationId: "phone",
    model: "Pixel 8",
  });
  expect(heard).toEqual([1]);
  expect(reported).toEqual([]);

  // A phone the API already knows is confirmed, and announced the same way.
  const again = route({
    status: 200,
    body: { kind: "confirmed", deviceId: "device-1" },
  });
  expect(
    await registerDeviceAtStart(
      again.client,
      installation(["phone"]),
      () => heard.push(0),
      (error) => reported.push(error),
    ),
  ).toBe("registered");
  expect(heard).toEqual([1, 0]);
});

test("a revoked installation is forgotten once and the phone registers again under a new one", async () => {
  const ids = installation(["revoked", "fresh"]);
  const api = scriptedClient((_url, sent) => {
    const id = (JSON.parse(sent.at(-1)!.body!) as { installationId: string })
      .installationId;
    return id === "revoked"
      ? Response.json({ kind: "device_revoked" }, { status: 403 })
      : Response.json({ kind: "registered", deviceId: "d2" }, { status: 201 });
  });
  let heard = 0;
  expect(
    await registerDeviceAtStart(
      api.client,
      ids,
      () => (heard += 1),
      () => undefined,
    ),
  ).toBe("registered");
  expect(ids.forgotten()).toBe(1);
  expect(
    api.sent.map(
      (request) =>
        (JSON.parse(request.body!) as { installationId: string })
          .installationId,
    ),
  ).toEqual(["revoked", "fresh"]);
  expect(heard).toBe(1);
});

test("a refusal announces nothing and is not reported as an error", async () => {
  const reported: unknown[] = [];
  let heard = 0;
  for (const kind of [
    "session_bound_to_other_device",
    "device_revoked",
  ] as const) {
    const api = route({ status: 403, body: { kind } });
    expect(
      await registerDeviceAtStart(
        api.client,
        // The id stays revoked after the forget: the second refusal is final.
        installation(["phone"]),
        () => (heard += 1),
        (error) => reported.push(error),
      ),
    ).toBe(kind);
  }
  expect(heard).toBe(0);
  expect(reported).toEqual([]);
});

test("a signed-out session is not reported (the API client already told the app), and an unexpected failure is", async () => {
  const signedOut = route({ status: 401, body: { kind: "unauthenticated" } });
  const reported: unknown[] = [];
  let heard = 0;
  expect(
    await registerDeviceAtStart(
      signedOut.client,
      installation(["phone"]),
      () => (heard += 1),
      (error) => reported.push(error),
    ),
  ).toBe("failed");
  expect(reported).toEqual([]);

  const broken = route({ status: 503, body: "busy" });
  expect(
    await registerDeviceAtStart(
      broken.client,
      installation(["phone"]),
      () => (heard += 1),
      (error) => reported.push(error),
    ),
  ).toBe("failed");
  expect(reported).toHaveLength(1);
  expect(heard).toBe(0);
});
