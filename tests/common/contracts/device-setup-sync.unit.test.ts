import {
  PutSetupSummary,
  SetupSummaryFact,
} from "@common/contracts/http/device-setup";
import { SETUP_FACTS_MAX } from "@common/contracts/limits";
import { SetupFact } from "@common/contracts/native/setup";
import { type JsonSchema } from "arktype";
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { setupFact, setupStatus } from "../../client/messenger/setup-samples";

// The setup summary request (http/device-setup.ts) is the native checklist's fact (native/setup.ts, FT-03)
// made strict for the wire. The two are separate definitions, so these tests fail when one moves without the
// other: the HTTP fact may differ from the native one only in being closed and in how it states `since`.

/** A schema without the two deliberate differences: closed objects, and `since`. */
function comparable(schema: r<JsonSchema>): unknown {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "additionalProperties")
        .map(([key, item]) => [key, walk(item)]),
    );
  };
  const copy = walk(schema) as {
    properties: Record<string, unknown>;
    required: string[];
  };
  const { since: _since, ...properties } = copy.properties;
  return {
    ...copy,
    properties,
    required: copy.required.filter((key) => key !== "since"),
  };
}

test("a summary's fact has the native fact's fields, ids, states, codes, counts and bounds", () => {
  expect(comparable(SetupSummaryFact.toJsonSchema())).toEqual(
    comparable(SetupFact.toJsonSchema()),
  );
});

test("every fact the native checklist reads is one the summary carries", () => {
  expect(
    PutSetupSummary.allows({ network: "whatsapp", facts: [setupFact] }),
  ).toBe(true);
  expect(
    PutSetupSummary.allows({ network: "instagram", facts: setupStatus.facts }),
  ).toBe(true);
  // The whole checklist fits one request, with room to add a fact.
  expect(SETUP_FACTS_MAX).toBeGreaterThanOrEqual(9);
});

test("the summary the Go sync service builds is a valid request, and a valid native fact each", async () => {
  const body: unknown = JSON.parse(
    await readFile(
      new URL("../../fixtures/setup-summary.json", import.meta.url),
      "utf8",
    ),
  );
  expect(PutSetupSummary.allows(body)).toBe(true);
  const { facts } = body as { facts: unknown[] };
  for (const fact of facts) expect(SetupFact.allows(fact)).toBe(true);
});

test("`since` is the one field the summary states more tightly than the native fact", () => {
  const since = (value: string) =>
    [
      SetupFact.allows({ ...setupFact, since: value }),
      SetupSummaryFact.allows({ ...setupFact, since: value }),
    ] as const;
  expect(since("2026-10-17T08:00:00Z")).toEqual([true, true]);
  expect(since("after lunch")).toEqual([true, false]);
});
