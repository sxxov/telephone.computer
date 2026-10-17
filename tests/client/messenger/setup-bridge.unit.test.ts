import { expect, test } from "bun:test";
import { subscribeSetupStatusChange } from "../../../packages/client/messenger/src/native/bridge";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";

const connection = {
  network: "whatsapp",
  connectionId: "c".repeat(48),
  generation: "g".repeat(48),
} as const;

function fakeEvents() {
  let listener: r<(event: r<{ change: unknown }>) => void> | undefined;
  return {
    native: {
      call: async () => "{}",
      addListener: (
        event: string,
        next: r<(event: r<{ change: unknown }>) => void>,
      ) => {
        if (event === "onSetupStatusChange") listener = next;
        return {
          remove: () => {
            listener = undefined;
          },
        };
      },
    },
    emit: (change: unknown) => listener?.({ change }),
    listening: () => listener !== undefined,
  };
}

test("setup status hints name the facts that changed; invalid ones are dropped", () => {
  const fake = fakeEvents();
  const received: unknown[] = [];
  const hints = subscribeSetupStatusChange(fake.native as never, (change) =>
    received.push(change),
  );
  fake.emit(JSON.stringify({ ...connection, facts: ["device_registered"] }));
  fake.emit(JSON.stringify({ ...connection, facts: ["not_a_fact"] }));
  fake.emit(JSON.stringify({ ...connection, facts: [] }));
  fake.emit(JSON.stringify(connection));
  fake.emit("not json");
  hints.remove();
  expect(received).toEqual([{ ...connection, facts: ["device_registered"] }]);
  expect(fake.listening()).toBe(false);
});

test("the read model exposes the setup hints beside its other subscriptions", () => {
  const fake = fakeEvents();
  const received: unknown[] = [];
  const hints = createReadModel(fake.native as never).subscribeSetup((change) =>
    received.push(change),
  );
  fake.emit(JSON.stringify({ ...connection, facts: ["sync_running"] }));
  hints.remove();
  expect(received).toEqual([{ ...connection, facts: ["sync_running"] }]);
});
