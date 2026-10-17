import {
  PutSetupSummary,
  PutSetupSummaryResult,
  SetupSummaryFact,
} from "@common/contracts/http/device-setup";
import {
  SETUP_FACT_COUNTS_MAX,
  SETUP_FACTS_MAX,
} from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";

// The setup summary request (FT-08, C131) carries the native checklist's facts (native/setup.ts, FT-03): the
// same fact ids, states, reason code pattern and bounds, but strict and with no free text.

const FACT_IDS = [
  "signed_in",
  "device_registered",
  "push_registered",
  "chat_app_linked",
  "history_received",
  "space_active",
  "chats_registered",
  "sync_running",
  "first_suggestion_ready",
] as const;

/** A fact as the native checklist reports it (the sample of the native bridge tests). */
const fact = {
  fact: "history_received",
  state: "working",
  code: "receiving",
  since: "2026-10-17T08:00:00Z",
  budgetMs: 600_000,
  stuck: false,
  counts: [
    { name: "conversations", value: 312 },
    { name: "chats", value: 120 },
  ],
};
const done = {
  fact: "signed_in",
  state: "done",
  code: null,
  since: "2026-10-17T08:00:00+08:00",
  budgetMs: 0,
  stuck: false,
  counts: [],
};
const summary = { network: "whatsapp", facts: [done, fact] };

test("a summary carries one connection's network and its facts, as the native checklist reports them", () => {
  expect(PutSetupSummary.allows(summary)).toBe(true);
  for (const network of ["whatsapp", "instagram", "facebook_messenger"])
    expect(PutSetupSummary.allows({ ...summary, network })).toBe(true);
  for (const network of ["telegram", "", undefined])
    expect(PutSetupSummary.allows({ ...summary, network })).toBe(false);
  expect(PutSetupSummary.allows({ facts: summary.facts })).toBe(false);
});

test("every fact id and state of the checklist is accepted, and nothing else", () => {
  for (const id of FACT_IDS)
    expect(SetupSummaryFact.allows({ ...done, fact: id })).toBe(true);
  for (const state of ["done", "working", "needs_user", "failing"])
    expect(SetupSummaryFact.allows({ ...done, state })).toBe(true);
  for (const id of ["signed_out", "SIGNED_IN", ""])
    expect(SetupSummaryFact.allows({ ...done, fact: id })).toBe(false);
  for (const state of ["ready", "stuck", ""])
    expect(SetupSummaryFact.allows({ ...done, state })).toBe(false);
});

test("a request is closed at every level, so nothing the checklist does not define fits", () => {
  expect(PutSetupSummary.allows({ ...summary, deviceId: "d1" })).toBe(false);
  expect(
    PutSetupSummary.allows({
      ...summary,
      facts: [{ ...fact, title: "Family chat" }],
    }),
  ).toBe(false);
  expect(
    PutSetupSummary.allows({
      ...summary,
      facts: [
        { ...fact, counts: [{ name: "chats", value: 1, label: "Family" }] },
      ],
    }),
  ).toBe(false);
});

test("reason codes, count names and times are bounded tokens and cannot carry text", () => {
  const codes = (code: unknown) => SetupSummaryFact.allows({ ...fact, code });
  expect(codes("a".repeat(64))).toBe(true);
  expect(codes(null)).toBe(true);
  for (const code of [
    "",
    "a".repeat(65),
    "Receiving",
    "wait for the phone",
    "relay-unreachable",
    "code1",
    undefined,
  ])
    expect(codes(code)).toBe(false);
  const counts = (name: string, value: unknown) =>
    SetupSummaryFact.allows({ ...fact, counts: [{ name, value }] });
  expect(counts("a".repeat(32), 0)).toBe(true);
  for (const name of ["", "a".repeat(33), "Chats", "message text"])
    expect(counts(name, 1)).toBe(false);
  for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, "7", null])
    expect(counts("chats", value)).toBe(false);
  const since = (value: unknown) =>
    SetupSummaryFact.allows({ ...fact, since: value });
  for (const value of [
    "2026-10-17T08:00:00Z",
    "2026-10-17T08:00:00.123456789Z",
    "2026-10-17T08:00:00-07:00",
  ])
    expect(since(value)).toBe(true);
  for (const value of [
    "",
    "yesterday",
    "2026-10-17",
    "2026-10-17 08:00:00",
    "2026-10-17T08:00:00Z and a message",
    1_792_000_000_000,
  ])
    expect(since(value)).toBe(false);
  expect(SetupSummaryFact.allows({ ...fact, budgetMs: -1 })).toBe(false);
  expect(SetupSummaryFact.allows({ ...fact, stuck: "no" })).toBe(false);
});

test("a summary has at least one fact, at most the checklist's size, each fact once, and bounded counts", () => {
  expect(PutSetupSummary.allows({ ...summary, facts: [] })).toBe(false);
  const facts = FACT_IDS.map((id) => ({ ...done, fact: id }));
  expect(PutSetupSummary.allows({ ...summary, facts })).toBe(true);
  expect(
    PutSetupSummary.allows({ ...summary, facts: [...facts, facts[0]] }),
  ).toBe(false);
  expect(SETUP_FACTS_MAX).toBeGreaterThanOrEqual(facts.length);
  const counts = (length: number) =>
    Array.from({ length }, (_, index) => ({
      name: `count_${"a".repeat(index)}`,
      value: index,
    }));
  expect(
    SetupSummaryFact.allows({ ...fact, counts: counts(SETUP_FACT_COUNTS_MAX) }),
  ).toBe(true);
  expect(
    SetupSummaryFact.allows({
      ...fact,
      counts: counts(SETUP_FACT_COUNTS_MAX + 1),
    }),
  ).toBe(false);
});

test("responses name the wait of a refused write, and a client reads an unknown outcome as unsupported", () => {
  for (const result of [
    { kind: "stored" },
    { kind: "too_soon", retryAfterMs: 1 },
    { kind: "device_registration_required" },
    { kind: "unauthenticated" },
  ])
    expect(PutSetupSummaryResult.allows(result)).toBe(true);
  for (const result of [
    { kind: "too_soon" },
    { kind: "too_soon", retryAfterMs: 0 },
    { kind: "too_soon", retryAfterMs: 1.5 },
  ])
    expect(PutSetupSummaryResult.allows(result)).toBe(false);
  expect(
    parseResponse(PutSetupSummaryResult, {
      kind: "too_soon",
      retryAfterMs: 4000,
      next: "future-field",
    }),
  ).toMatchObject({ kind: "too_soon", retryAfterMs: 4000 });
  expect(
    parseResponse(PutSetupSummaryResult, { kind: "future-outcome" }),
  ).toEqual({ kind: "unsupported" });
});
