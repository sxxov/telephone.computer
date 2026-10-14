import {
  RefineSuggestion,
  RefineSuggestionResult,
} from "@common/contracts/http/refine";
import {
  MAX_REFINE_DRAFT_LENGTH,
  MAX_REFINE_INSTRUCTION_LENGTH,
} from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { DeviceFrame, WorkerFrame } from "@common/contracts/ws/job-stream";
import {
  DraftFrame,
  RefinedFrame,
  refinedFill,
} from "@common/contracts/ws/refine";
import { expect, test } from "bun:test";

const request = {
  groupId: "group-a",
  chatKey: "c".repeat(64),
  targetKey: "a".repeat(64),
  draftRevision: 3,
};
const draft = {
  kind: "draft",
  draftRevision: 3,
  text: "ok see you at 8",
  instruction: "warmer",
};

test("the refine request is content-free and strict", () => {
  expect(RefineSuggestion.allows(request)).toBe(true);
  for (const value of [
    { ...request, text: "my draft" },
    { ...request, instruction: "warmer" },
    { ...request, draftRevision: -1 },
    { ...request, chatKey: "alias" },
    { ...request, targetKey: "A".repeat(64) },
  ])
    expect(RefineSuggestion.allows(value)).toBe(false);
});

test("refine answers parse with parseResponse and tolerate later kinds", () => {
  for (const value of [
    { kind: "enqueued", jobId: "job-1" },
    { kind: "not_authorized" },
    { kind: "not_replyable" },
    { kind: "unknown_chat" },
    { kind: "device_registration_required" },
    { kind: "capacity_exhausted" },
  ])
    expect(parseResponse(RefineSuggestionResult, value)).toEqual(
      value as RefineSuggestionResult,
    );
  expect(parseResponse(RefineSuggestionResult, { kind: "later" })).toEqual({
    kind: "unsupported",
  });
  expect(RefineSuggestionResult.allows({ kind: "enqueued" })).toBe(false);
});

test("a draft frame binds its revision and bounds the draft and the instruction, not both blank", () => {
  for (const value of [
    draft,
    { ...draft, text: "" },
    { ...draft, instruction: "" },
    { ...draft, text: "x".repeat(MAX_REFINE_DRAFT_LENGTH) },
    { ...draft, instruction: "x".repeat(MAX_REFINE_INSTRUCTION_LENGTH) },
  ]) {
    expect(DraftFrame.allows(value)).toBe(true);
    expect(DeviceFrame.allows(value)).toBe(true);
  }
  for (const value of [
    { ...draft, text: " ", instruction: "\n" },
    { ...draft, text: "x".repeat(MAX_REFINE_DRAFT_LENGTH + 1) },
    { ...draft, instruction: "x".repeat(MAX_REFINE_INSTRUCTION_LENGTH + 1) },
    { ...draft, draftRevision: -1 },
    { ...draft, groupId: "group-a" },
  ]) {
    expect(DraftFrame.allows(value)).toBe(false);
    expect(DeviceFrame.allows(value)).toBe(false);
  }
});

test("a refined frame fills the composer only for the draft revision it answers", () => {
  const refined = { kind: "refined", draftRevision: 3, text: "Yes, at 8!" };
  expect(WorkerFrame.allows(refined)).toBe(true);
  for (const value of [
    { ...refined, text: "" },
    { ...refined, text: "x".repeat(MAX_REFINE_DRAFT_LENGTH + 1) },
  ])
    expect(RefinedFrame.allows(value)).toBe(false);
  const parsed = RefinedFrame.assert(refined);
  expect(refinedFill(parsed, 3)).toEqual({ kind: "fill", text: "Yes, at 8!" });
  expect(refinedFill(parsed, 2)).toEqual({ kind: "stale" });
  expect(refinedFill(parsed, 4)).toEqual({ kind: "stale" });
});
