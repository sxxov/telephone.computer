import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import {
  clearMediaCaches,
  clearedText,
  refreshMediaReads,
} from "../../../packages/client/messenger/src/features/account/cache";
import { connection } from "./read-model.support";

// Clearing the media cache (M10, U15): the totals across connections, a
// failing connection, what screens read again, and the words.

function local(network: "whatsapp" | "instagram"): LocalConnection {
  const { connectionId, generation } = connection(network);
  return { version: 1, network, connectionId, generation };
}

test("clearing adds up what each connection freed and names the one that failed", async () => {
  const reported: unknown[] = [];
  const asked: string[] = [];
  const cleared = await clearMediaCaches(
    {
      bridge: {
        clearMediaCache: async (request) => {
          asked.push(request.network);
          if (request.network === "instagram") throw new Error("closed");
          return { freedBytes: 3_000_000, files: 4 };
        },
      },
      report: (error) => reported.push(error),
    },
    [local("whatsapp"), local("instagram")],
  );
  expect(asked).toEqual(["whatsapp", "instagram"]);
  expect(cleared).toEqual({
    freedBytes: 3_000_000,
    files: 4,
    failed: ["instagram"],
  });
  expect(reported).toHaveLength(1);
  expect(clearedText(cleared)).toBe(
    "Cleared 4 files, 2.9 MB. They load again when you open them. Could not clear instagram.",
  );
});

test("an empty cache says so, and nothing is said before a clear ran", () => {
  expect(clearedText(undefined)).toBe("");
  expect(clearedText({ freedBytes: 0, files: 0, failed: [] })).toBe(
    "Nothing to clear. Photos and files load again when you open them.",
  );
  // Sizes read in bytes up to a kilobyte, then kilobytes, then megabytes.
  const sizes = [1, 1023, 1024, 1536, 1024 * 1024, 5.5 * 1024 * 1024].map(
    (freedBytes) =>
      clearedText({ freedBytes, files: 1, failed: [] }).match(
        /Cleared 1 files, (.*?)\. /,
      )?.[1],
  );
  expect(sizes).toEqual([
    "1 bytes",
    "1023 bytes",
    "1.0 KB",
    "1.5 KB",
    "1.0 MB",
    "5.5 MB",
  ]);
});

test("every media read of a cleared connection is read again, and no other", async () => {
  const invalidated: unknown[] = [];
  await refreshMediaReads(
    {
      invalidateQueries: async (filters) => {
        invalidated.push(filters.queryKey);
      },
    },
    [local("whatsapp")],
  );
  const { connectionId, generation } = connection("whatsapp");
  expect(invalidated).toEqual([
    ["readModel", "whatsapp", connectionId, generation, "media"],
  ]);
});
