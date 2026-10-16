import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import {
  coverageText,
  readImportCoverage,
} from "../../../packages/client/messenger/src/features/sync/coverage";
import { connection } from "./read-model.support";

// Import coverage (M10, history-import.md): the five counts kept apart, as
// the bridge reads them, and the line the screen shows for them.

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

test("the line keeps failed and unavailable apart from processed, and shows them only when there are some", () => {
  expect(coverageText("whatsapp", undefined)).toBe(
    "WhatsApp history: checking",
  );
  expect(
    coverageText("instagram", {
      discovered: 0,
      fetched: 0,
      processed: 0,
      failed: 0,
      unavailable: 0,
    }),
  ).toBe("Instagram history: nothing found yet");
  expect(
    coverageText("facebook_messenger", {
      discovered: 250,
      fetched: 250,
      processed: 150,
      failed: 0,
      unavailable: 0,
    }),
  ).toBe("Messenger history: 250 found · 250 fetched · 150 processed");
  expect(
    coverageText("whatsapp", {
      discovered: 250,
      fetched: 240,
      processed: 150,
      failed: 40,
      unavailable: 50,
    }),
  ).toBe(
    "WhatsApp history: 250 found · 240 fetched · 150 processed · 40 failed · 50 unavailable",
  );
});
