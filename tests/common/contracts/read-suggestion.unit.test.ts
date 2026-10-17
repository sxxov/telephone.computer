import { ReadSuggestionResult } from "@common/contracts/http/suggestions";
import { type } from "arktype";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";

test("a suggestion read keeps each known kind and reads a newer kind as unsupported", () => {
  for (const kind of [
    "not_replyable",
    "not_processed",
    "not_authorized",
    "unknown_chat",
    "device_registration_required",
    "capacity_exhausted",
  ] as const)
    expect(parseResponse(ReadSuggestionResult, { kind })).toEqual({ kind });
  expect(
    parseResponse(ReadSuggestionResult, { kind: "pending", jobId: "job-1" }),
  ).toMatchObject({ kind: "pending" });
  expect(
    parseResponse(ReadSuggestionResult, { kind: "regenerating", eta: 3 }),
  ).toEqual({ kind: "unsupported" });
});

const coverage = {
  owners: 2,
  ownersSearched: 2,
  timedOut: 0,
  truncated: false,
};
const sources = {
  total: 7,
  memories: [{ ownerId: "user-1", memoryId: "memory-1" }],
};

test("a ready read carries each option's text and the memories it was generated from, and refuses an option without them", () => {
  const ready: ReadSuggestionResult = {
    kind: "ready",
    options: [{ text: "Yes, 8 pm", sources }],
    generatedAt: "2026-10-17T08:00:00.000Z",
    coverage,
  };
  expect(parseResponse(ReadSuggestionResult, ready)).toEqual(ready);
  expect(
    parseResponse(ReadSuggestionResult, {
      ...ready,
      options: [{ text: "Yes, 8 pm" }],
    }),
  ).not.toEqual(ready);
  // At most SUGGESTION_SOURCES_SHOWN memories are named; the rest are counted.
  const named = (count: number) =>
    ReadSuggestionResult({
      ...ready,
      options: [
        {
          text: "Yes",
          sources: {
            total: 9,
            memories: Array.from({ length: count }, (_, index) => ({
              ownerId: "user-1",
              memoryId: `memory-${String(index)}`,
            })),
          },
        },
      ],
    });
  expect(named(5) instanceof type.errors).toBe(false);
  expect(named(6) instanceof type.errors).toBe(true);
});
