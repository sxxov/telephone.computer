import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import { readImportCoverage } from "../../../packages/client/messenger/src/features/sync/coverage";
import { connection } from "./read-model.support";

// Import coverage (M10, history-import.md): the five counts kept apart, as
// the bridge reads them. The first run's import screen shows them.

test("a connection's coverage is read by its handle", async () => {
  const requests: unknown[] = [];
  const { connectionId, generation } = connection("whatsapp");
  const local: LocalConnection = {
    version: 1,
    network: "whatsapp",
    connectionId,
    generation,
  };
  const coverage = await readImportCoverage(
    {
      readImportCoverage: async (request) => {
        requests.push(request);
        return {
          discovered: 10,
          fetched: 9,
          processed: 7,
          failed: 1,
          unavailable: 1,
        };
      },
    },
    local,
  );
  expect(coverage.processed).toBe(7);
  expect(requests).toEqual([{ network: "whatsapp", connectionId, generation }]);
});
