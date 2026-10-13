import { expect, mock, test } from "bun:test";

import type {
  LocalConnection,
  LocalConnectorChange,
} from "@common/contracts/connector";

let localChangeListener: ((change: unknown) => void) | null = null;

await mock.module(
  "../../../packages/client/messenger/modules/connector-runtime",
  () => ({
    ConnectorRuntime: {
      addListener: (
        event: r<"onLocalChange">,
        listener: r<(change: unknown) => void>,
      ) => {
        if (event !== "onLocalChange")
          throw new Error("Unexpected native event");
        localChangeListener = listener;
        return {
          remove: () => {
            localChangeListener = null;
          },
        };
      },
    },
  }),
);

const { subscribeConnectorChanges } =
  await import("../../../packages/client/messenger/src/connectors/runtime.js");

const connection = {
  version: 1,
  network: "whatsapp",
  connectionId: "connection-a",
  generation: "generation-a",
} satisfies LocalConnection;

test("connector change subscription emits only validated exact-handle content-free hints and detaches", () => {
  let changes = 0;
  const subscription = subscribeConnectorChanges(connection, () => {
    changes += 1;
  });
  const listener = localChangeListener;
  if (listener === null) throw new Error("Native listener was not registered");
  const current: LocalConnectorChange = { ...connection };

  listener(current);
  expect(changes).toBe(1);
  listener("not-an-identity-object");
  listener({ ...current, generation: "old-generation" });
  listener({ ...current, connectionId: "other-connection" });
  listener({ ...current, network: "instagram" });
  listener({ ...current, text: "private message content" });
  expect(changes).toBe(1);

  subscription.remove();
  expect(localChangeListener).toBeNull();
});
