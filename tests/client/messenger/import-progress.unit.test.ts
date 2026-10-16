import { expect, test } from "bun:test";
import {
  importedText,
  importOverall,
  importRow,
} from "../../../packages/client/messenger/src/features/sync/import-progress";

// The first run's "Importing Chats" numbers (UI-08), from the coverage counts.

const coverage = (rest: Partial<Record<string, number>> = {}) => ({
  discovered: 0,
  fetched: 0,
  processed: 0,
  failed: 0,
  unavailable: 0,
  ...rest,
});

test("a network the import has not reported on waits; one that has found nothing is looking", () => {
  expect(importRow("whatsapp", undefined)).toMatchObject({
    state: "waiting",
    right: "Waiting",
    status: "Waiting to start",
    fraction: 0,
  });
  expect(importRow("instagram", coverage())).toMatchObject({
    state: "looking",
    right: "Starting",
    status: "Looking for messages",
    fraction: 0,
  });
});

test("a network part-way shows the share and the counts, and one that is finished says so", () => {
  expect(
    importRow(
      "whatsapp",
      coverage({ discovered: 128, fetched: 100, processed: 94 }),
    ),
  ).toMatchObject({
    state: "importing",
    right: "73%",
    status: "Found 128 · imported 94",
    processed: 94,
    discovered: 128,
  });
  const done = importRow(
    "facebook_messenger",
    coverage({ discovered: 21, fetched: 21, processed: 21 }),
  );
  expect(done).toMatchObject({ state: "done", fraction: 1, right: "100%" });
});

test("failed and unavailable messages count as finished with, and are named, never folded into imported", () => {
  const row = importRow(
    "whatsapp",
    coverage({
      discovered: 100,
      fetched: 100,
      processed: 90,
      failed: 6,
      unavailable: 4,
    }),
  );
  expect(row).toMatchObject({ state: "done", handled: 100, processed: 90 });
  expect(row.status).toBe("Found 100 · imported 90 · 6 failed · 4 unavailable");
  // Counts that overshoot never push the bar past full.
  expect(
    importRow(
      "whatsapp",
      coverage({ discovered: 10, processed: 10, failed: 5 }),
    ).fraction,
  ).toBe(1);
});

test("the whole import is the sum of its networks, done only when every one is", () => {
  const rows = [
    importRow("whatsapp", coverage({ discovered: 128, processed: 94 })),
    importRow("instagram", coverage({ discovered: 36, processed: 36 })),
    importRow("facebook_messenger", coverage({ discovered: 21, processed: 8 })),
  ];
  const overall = importOverall(rows);
  expect(overall).toMatchObject({
    done: false,
    figure: "138",
    caption: "of 185 messages",
    label: "Imported 138 of 185 messages",
    processed: 138,
  });
  expect(overall.fraction).toBeCloseTo(138 / 185, 5);
  const finished = importOverall([
    importRow("whatsapp", coverage({ discovered: 5, processed: 5 })),
    importRow("instagram", coverage({ discovered: 3, processed: 3 })),
  ]);
  expect(finished).toMatchObject({ done: true, fraction: 1, figure: "8" });
});

test("nothing found yet is not done, and there is nothing to finish before an app is linked", () => {
  expect(importOverall([])).toMatchObject({
    done: false,
    fraction: 0,
    figure: "0",
    caption: "none found yet",
  });
  expect(importOverall([importRow("whatsapp", undefined)]).done).toBe(false);
  expect(importOverall([importRow("whatsapp", coverage())]).done).toBe(false);
});

test("large counts are shortened to fit the ring", () => {
  const big = importOverall([
    importRow("whatsapp", coverage({ discovered: 52_000, processed: 12_345 })),
  ]);
  expect(big.figure).toBe("12K");
  expect(big.caption).toBe("of 52K messages");
  const huge = importOverall([
    importRow(
      "whatsapp",
      coverage({ discovered: 2_400_000, processed: 1_250_000 }),
    ),
  ]);
  expect(huge.figure).toBe("1.3M");
  expect(
    importOverall([
      importRow("whatsapp", coverage({ discovered: 9999, processed: 9999 })),
    ]).figure,
  ).toBe("9999");
});

test("the recap says how many messages are imported", () => {
  expect(importedText(0)).toBe("Your history is still being found");
  expect(importedText(1)).toBe("1 message imported");
  expect(importedText(185)).toBe("185 messages imported");
  expect(importedText(12_345)).toBe("12K messages imported");
});
