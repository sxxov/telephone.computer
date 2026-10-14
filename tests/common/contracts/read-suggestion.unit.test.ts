import { ReadSuggestionResult } from "@common/contracts/http/suggestions";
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
