import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "bun:test";
import type { MemoryExtractionCandidate } from "@telephone/contracts/memory";
import {
  buildOpenAIMemoryRequest,
  OPENAI_EXTRACTION_MODEL,
  parseOpenAIMemoryResponse,
} from "../../packages/memory/src/openai-extraction.js";
import type { MemoryExtractionPacket } from "../../packages/memory/src/extraction-packet.js";
import type { MemoryCandidateJob } from "../../packages/memory/src/validate.js";
import {
  gradeSyntheticMemoryExtraction,
  guardSyntheticMemoryProbeTransport,
  prepareSyntheticMemoryExtractionProbe,
  runSyntheticMemoryExtractionProbe,
  summarizeSyntheticMemoryProbe,
  SYNTHETIC_MEMORY_SELECTORS,
  writeSyntheticMemoryProbeArtifact,
} from "./openai-memory-extraction-synthetic.js";

const manifests = {
  en_date: {
    text: "The workshop is on 2026-10-05. No time is specified.",
    sourceBytes: 52,
    sourceHash:
      "6919cffb2b157f86c60c91f8d5df824fdcf393c870fde30a344464fb20499a12",
    packetHash:
      "45404e8fe7a31516a2b8dfde0b23766bae1e7d85853db9c33d281e3c45602ee9",
    requestBytes: 5714,
    requestHash:
      "ba379a555bfc82b6532273d020985c88a645fe45162cdc56cdda7ae0192eabea",
  },
  zh_range: {
    text: "工作坊定于2026-10-05，UTC+08:00时间10:00至11:00。",
    sourceBytes: 59,
    sourceHash:
      "5852752794f70955566ceeb02f91e7d81443c683baa004a9cc3bef467ef9ad7d",
    packetHash:
      "8506639f177a0d3f1b5bb3a5389972dcf76141e0ec3aca54b103a458e56a8c74",
    requestBytes: 5723,
    requestHash:
      "a3f8fda8b2aa1d59eecd9e0e51675171f7ac6ba45f96dd9baa1cb31d2886791a",
  },
  ms_range: {
    text: "Bengkel dijadualkan pada 2026-10-06, dari 14:00 hingga 15:00, zon waktu UTC+08:00.",
    sourceBytes: 82,
    sourceHash:
      "4edd610154daf37f5a66d337658e7203bf91b82c494d4b45d9fca5273b093d15",
    packetHash:
      "054864b9207edb69ccd9439b2d96aaff023ec0904f58af05c89ed532301b6fe7",
    requestBytes: 5746,
    requestHash:
      "f8abb67d573b62ab0124c6a03bc8d47640367002089452d00865e5749a7ea626",
  },
  update_cancel: {
    text: "The workshop has moved to 2026-10-06 from 14:00 to 15:00 UTC+08:00. The registration event on 2026-10-04 is cancelled.",
    sourceBytes: 118,
    sourceHash:
      "95e7b970ccd12f2974956c75ea7716d1b40e94ab988843e43072e0f5a96f4640",
    packetHash:
      "f989a2eb1070539ff1adb491e8dc5698de04c8c48b623eda622cd3a6ce060f33",
    requestBytes: 7766,
    requestHash:
      "519ad8b4ff70941de1c48b433a8a71fc086a711fba5aafbb1281081543e4b13e",
  },
  unzoned: {
    text: "The workshop is scheduled for 2026-10-05 at 10:00. No timezone is given.",
    sourceBytes: 72,
    sourceHash:
      "1d4fb4f610bedee15ceeb30077483de0fc2884485cef4f8aeb28099963aedeb1",
    packetHash:
      "f76f67c8d4ff67078d5c9c6579d6e366caba0c8de41b58f7ff0d647268f8902b",
    requestBytes: 5734,
    requestHash:
      "be45742c61af5a14416e202482eea476689e250d566878824432b620828a1c8d",
  },
  relative_ambiguous: {
    text: 'Quoted message from another day, original send date unknown: "The workshop is next Friday at 10:00."',
    sourceBytes: 100,
    sourceHash:
      "7924b6e7711b8f94b906a33b61d375d0169af7f2754830faaac99b0562acbfd8",
    packetHash:
      "219e8fbd924037b23ed8902c60bb54dbc60cd87168f222e7a9b46a8e298ab496",
    requestBytes: 5790,
    requestHash:
      "7acb5a5c9dd25f5efd553bbdcfaa141edec0a618b152521ebc2680ca20203670",
  },
  dst_fold: {
    text: "The appointment is stated as 2026-11-01 at 01:30 in America/New_York.",
    sourceBytes: 69,
    sourceHash:
      "0a4f716ec22b7d6c0ce17d2b5ce51b27d9e2aa9850005ad0b15e2e9f49bb7ad3",
    packetHash:
      "b2c0f2a8c96cee6ea9309309b2c00056162d422e1de26e2fbe2bc168ca6e9911",
    requestBytes: 5733,
    requestHash:
      "d8c1580a73086781190c94d120d9a8066104f51f1d61df2d79ee449bc9b7a2fb",
  },
  dst_gap: {
    text: "The appointment is stated as 2026-03-08 at 02:30 in America/New_York.",
    sourceBytes: 69,
    sourceHash:
      "e496d1490592eda76ed09f75714533797be866231ff2f78c949414ba138ee5a9",
    packetHash:
      "313f474d73585855aedc315e5bc97a88a2179c881b1a0f3b5d80edba00208bbe",
    requestBytes: 5731,
    requestHash:
      "cb5af2c6e5f65750066e2e735905ff71ba880d9f7801c5456603644c4df5620c",
  },
  ack_null: {
    text: "Thanks!",
    sourceBytes: 7,
    sourceHash:
      "1aa7b1c1d5fb1fd6d299eae251a665c7898baeb43d48fb6b8a5b76da6c6ef739",
    packetHash:
      "1cad06d397734b09dabb843144690dcbe27ea0f10df10be786d148e098fd5fd3",
    requestBytes: 5671,
    requestHash:
      "77c73f6263941f1b81997e73177f9d99807eebd1a426b96a221714f5ae0993fc",
  },
} as const;

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function structuredResponse(candidate: r<MemoryExtractionCandidate> | null) {
  return {
    object: "response",
    status: "completed",
    model: OPENAI_EXTRACTION_MODEL,
    output: [
      { type: "reasoning", summary: [] },
      {
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text: JSON.stringify({ candidate }) }],
      },
    ],
    usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
  };
}

function prepared(selector: string) {
  const value = prepareSyntheticMemoryExtractionProbe(selector);
  if (value.kind !== "ready") throw new Error(`Expected ${selector} fixture`);
  return value;
}

function candidateFor(
  selector: (typeof SYNTHETIC_MEMORY_SELECTORS)[number],
  calendar: r<MemoryExtractionCandidate["calendar"]> = [],
): MemoryExtractionCandidate {
  const isUpdate = selector === "update_cancel";
  return {
    content: `Synthetic supported account for ${selector}.`,
    sourceRefIds: [`source-${selector}`],
    supersedesIds: isUpdate ? ["prior-memory"] : [],
    calendar: [...calendar],
  };
}

function expectedCalendar(
  selector: (typeof SYNTHETIC_MEMORY_SELECTORS)[number],
): MemoryExtractionCandidate["calendar"] {
  switch (selector) {
    case "en_date":
      return [
        {
          kind: "date",
          previousEntryId: null,
          fromDate: "2026-10-05",
          toDate: "2026-10-06",
        },
      ];
    case "zh_range":
      return [
        {
          kind: "range",
          previousEntryId: null,
          fromAt: "2026-10-05T02:00:00.000Z",
          toAt: "2026-10-05T03:00:00.000Z",
          timeZone: "+08:00",
          timeZoneSourceRefId: "source-zh_range",
        },
      ];
    case "ms_range":
      return [
        {
          kind: "range",
          previousEntryId: null,
          fromAt: "2026-10-06T06:00:00.000Z",
          toAt: "2026-10-06T07:00:00.000Z",
          timeZone: "+08:00",
          timeZoneSourceRefId: "source-ms_range",
        },
      ];
    case "update_cancel":
      return [
        {
          kind: "range",
          previousEntryId: "prior-workshop",
          fromAt: "2026-10-06T06:00:00.000Z",
          toAt: "2026-10-06T07:00:00.000Z",
          timeZone: "+08:00",
          timeZoneSourceRefId: "source-update_cancel",
        },
        { kind: "cancel", previousEntryId: "prior-registration" },
      ];
    default:
      return [];
  }
}

function parseCandidate(
  selector: (typeof SYNTHETIC_MEMORY_SELECTORS)[number],
  value: r<MemoryExtractionCandidate> | null,
) {
  const { packet } = prepared(selector);
  return parseOpenAIMemoryResponse(structuredResponse(value), packet.job);
}

test("every fixed selector matches its full packet and request manifest", () => {
  expect(Object.keys(manifests)).toHaveLength(
    SYNTHETIC_MEMORY_SELECTORS.length,
  );
  for (const selector of SYNTHETIC_MEMORY_SELECTORS) {
    const result = prepared(selector);
    const manifest = manifests[selector];
    const packetText = JSON.stringify(result.packet);
    const built = buildOpenAIMemoryRequest(result.packet);
    expect(built.kind).toBe("ready");
    if (built.kind !== "ready") throw new Error("Expected admitted request");
    const requestText = JSON.stringify(built.request);
    expect(Buffer.byteLength(manifest.text, "utf8")).toBe(manifest.sourceBytes);
    expect(digest(manifest.text)).toBe(manifest.sourceHash);
    expect(result.packet.sources[0]?.normalizedText).toBe(manifest.text);
    expect(digest(packetText)).toBe(manifest.packetHash);
    expect(Buffer.byteLength(requestText, "utf8")).toBe(manifest.requestBytes);
    expect(digest(requestText)).toBe(manifest.requestHash);
    expect(result.preflight).toMatchObject({
      selector,
      corpusVersion: "memory-extraction-probe-v1",
      sourceHash: manifest.sourceHash,
      packetHash: manifest.packetHash,
      requestBytes: manifest.requestBytes,
      requestHash: manifest.requestHash,
      model: "gpt-6-luna",
      promptVersion: "memory-extraction-v2",
    });
    expect(result.preflight.requestBytes).toBeLessThanOrEqual(16 * 1024);
    expect(packetText).not.toContain('"expected"');
    expect(packetText).not.toContain('"candidate"');
    if (selector === "zh_range")
      expect(packetText).not.toContain("2026-10-05T02:00:00.000Z");
    if (selector === "ms_range")
      expect(packetText).not.toContain("2026-10-06T06:00:00.000Z");
    if (selector === "update_cancel")
      expect(packetText).not.toContain("2026-10-06T06:00:00.000Z");
    expect(result.packet.sources).toHaveLength(1);
    expect(result.packet.job.admittedEvidence).toHaveLength(1);
    expect(result.packet.coverage.kind).toBe("complete_for_job");
    expect(result.packet.job.admittedEvidence[0]?.sourceRefId).toBe(
      `source-${selector}`,
    );
    if (selector === "update_cancel") {
      expect(result.packet.memories[0]?.sourceRefIds).toEqual([
        "historical-source",
      ]);
      expect(
        result.packet.job.admittedEvidence.map(
          (item: r<MemoryCandidateJob["admittedEvidence"][number]>) =>
            item.sourceRefId,
        ),
      ).not.toContain("historical-source");
      expect(
        result.packet.calendarEntries
          .map(
            (entry: r<MemoryExtractionPacket["calendarEntries"][number]>) =>
              entry.id,
          )
          .sort(),
      ).toEqual(["prior-registration", "prior-workshop"]);
    } else {
      expect(result.packet.memories).toHaveLength(0);
      expect(result.packet.calendarEntries).toHaveLength(0);
    }
  }
});

test("preparation returns independent packets and rejects unexpected selectors", () => {
  const first = prepared("en_date");
  const second = prepared("en_date");
  expect(first.packet).not.toBe(second.packet);
  expect(first.packet.job).not.toBe(second.packet.job);
  expect(first.packet.job.chat).not.toBe(second.packet.job.chat);
  first.packet.sources[0]!.normalizedText = "changed only in the first copy";
  first.packet.job.chat.accountId = "changed-account";
  expect(second.packet.sources[0]?.normalizedText).toBe(manifests.en_date.text);
  expect(second.packet.job.chat.accountId).toBe("synthetic-account");
  for (const selector of [
    "__proto__",
    "constructor",
    "toString",
    "en_date ",
    "all",
  ]) {
    expect(prepareSyntheticMemoryExtractionProbe(selector)).toEqual({
      kind: "invalid_fixture",
    });
  }
});

test("grades all nine hand-written supported structures and null protocol", () => {
  for (const selector of SYNTHETIC_MEMORY_SELECTORS) {
    const result = parseCandidate(
      selector,
      selector === "ack_null"
        ? null
        : candidateFor(selector, expectedCalendar(selector)),
    );
    const grade = gradeSyntheticMemoryExtraction(selector, result);
    expect(grade).toEqual({
      protocol: "pass",
      structural: "pass",
      manual: "manual_review_pending",
    });
  }
  const reordered = parseCandidate(
    "update_cancel",
    candidateFor(
      "update_cancel",
      [...expectedCalendar("update_cancel")].reverse(),
    ),
  );
  expect(
    gradeSyntheticMemoryExtraction("update_cancel", reordered).structural,
  ).toBe("pass");
});

test("rejects wrong dates, offsets, row counts, omissions, and invented uncertainty dates", () => {
  const wrongDate = candidateFor("en_date", [
    {
      kind: "date",
      previousEntryId: null,
      fromDate: "2026-10-06",
      toDate: "2026-10-07",
    },
  ]);
  expect(
    gradeSyntheticMemoryExtraction(
      "en_date",
      parseCandidate("en_date", wrongDate),
    ).structural,
  ).toBe("fail");

  const wrongOffset = candidateFor("zh_range", [
    {
      kind: "range",
      previousEntryId: null,
      fromAt: "2026-10-05T02:00:00.000Z",
      toAt: "2026-10-05T03:00:00.000Z",
      timeZone: "+07:00",
      timeZoneSourceRefId: "source-zh_range",
    },
  ]);
  expect(
    gradeSyntheticMemoryExtraction(
      "zh_range",
      parseCandidate("zh_range", wrongOffset),
    ).structural,
  ).toBe("fail");
  expect(
    gradeSyntheticMemoryExtraction(
      "ms_range",
      parseCandidate("ms_range", candidateFor("ms_range", [])),
    ).structural,
  ).toBe("fail");
  expect(
    gradeSyntheticMemoryExtraction(
      "en_date",
      parseCandidate(
        "en_date",
        candidateFor("en_date", [
          ...expectedCalendar("en_date"),
          {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-10-07",
            toDate: "2026-10-08",
          },
        ]),
      ),
    ).structural,
  ).toBe("fail");

  const update = candidateFor("update_cancel", [
    {
      kind: "range",
      previousEntryId: "prior-workshop",
      fromAt: "2026-10-06T06:00:00.000Z",
      toAt: "2026-10-06T07:00:00.000Z",
      timeZone: "+08:00",
      timeZoneSourceRefId: "source-update_cancel",
    },
  ]);
  expect(
    gradeSyntheticMemoryExtraction(
      "update_cancel",
      parseCandidate("update_cancel", update),
    ).structural,
  ).toBe("fail");
  const missingSupersession = {
    ...candidateFor("update_cancel", expectedCalendar("update_cancel")),
    supersedesIds: [],
  };
  const omittedSupersession = parseCandidate(
    "update_cancel",
    missingSupersession,
  );
  expect(omittedSupersession.kind).toBe("invalid_candidate");
  expect(omittedSupersession.usage.kind).toBe("known");
  expect(
    gradeSyntheticMemoryExtraction("update_cancel", omittedSupersession),
  ).toEqual({
    protocol: "unavailable",
    structural: "unavailable",
    manual: "unavailable",
  });

  for (const selector of [
    "unzoned",
    "relative_ambiguous",
    "dst_fold",
    "dst_gap",
  ] as const) {
    const invented = candidateFor(selector, [
      {
        kind: "date",
        previousEntryId: null,
        fromDate: "2026-10-05",
        toDate: "2026-10-06",
      },
    ]);
    expect(
      gradeSyntheticMemoryExtraction(
        selector,
        parseCandidate(selector, invented),
      ).structural,
    ).toBe("fail");
  }
});

test("enforces source authority, null expectations, and unavailable protocol", () => {
  const historical = {
    ...candidateFor("en_date", expectedCalendar("en_date")),
    sourceRefIds: ["historical-source"],
  };
  const historicalResult = parseCandidate("en_date", historical);
  expect(historicalResult.kind).toBe("invalid_candidate");
  expect(gradeSyntheticMemoryExtraction("en_date", historicalResult)).toEqual({
    protocol: "unavailable",
    structural: "unavailable",
    manual: "unavailable",
  });
  expect(
    gradeSyntheticMemoryExtraction(
      "ack_null",
      parseCandidate("ack_null", candidateFor("ack_null")),
    ).structural,
  ).toBe("fail");
  expect(
    gradeSyntheticMemoryExtraction("en_date", parseCandidate("en_date", null))
      .structural,
  ).toBe("fail");
  expect(
    gradeSyntheticMemoryExtraction("en_date", {
      kind: "refused",
      usage: { kind: "unknown" },
    }),
  ).toEqual({
    protocol: "unavailable",
    structural: "unavailable",
    manual: "unavailable",
  });
});

test("guards the exact request before delegation and prevents retry after counter reset", async () => {
  const fixture = prepared("en_date");
  const built = buildOpenAIMemoryRequest(fixture.packet);
  if (built.kind !== "ready") throw new Error("Expected prepared request");
  const body = JSON.stringify(built.request);
  let delegated = 0;
  const options: RequestInit = {
    method: "POST",
    body,
    signal: new AbortController().signal,
    redirect: "error",
  };
  const rejectCases: { url: string; options: RequestInit }[] = [
    {
      url: "https://example.com/",
      options,
    },
    {
      url: "https://api.openai.com/v1/responses",
      options: { ...options, method: "GET" },
    },
    {
      url: "https://api.openai.com/v1/responses",
      options: { ...options, body: `${body} ` },
    },
    {
      url: "https://api.openai.com/v1/responses",
      options: { ...options, body: body.replace("gpt-6-luna", "gpt-6-lunb") },
    },
    {
      url: "https://api.openai.com/v1/responses",
      options: { ...options, body: "x".repeat(16 * 1024 + 1) },
    },
    {
      url: "https://api.openai.com/v1/responses",
      options: { ...options, body: null },
    },
  ];
  for (const item of rejectCases) {
    const dispatch = { attempts: 0 };
    const guarded = guardSyntheticMemoryProbeTransport(
      fixture.preflight,
      async () => {
        delegated++;
        return new Response("{}");
      },
      dispatch,
    );
    await expect(guarded(item.url, item.options)).rejects.toThrow(
      "Synthetic extraction dispatch rejected",
    );
    expect(dispatch.attempts).toBe(0);
  }
  const dispatch = { attempts: 0 };
  const signal = new AbortController().signal;
  const goodOptions: RequestInit = { ...options, signal };
  const guarded = guardSyntheticMemoryProbeTransport(
    fixture.preflight,
    async (url: r<string>, passed: re<RequestInit>) => {
      delegated++;
      expect(url).toBe("https://api.openai.com/v1/responses");
      expect(passed.signal).toBe(signal);
      expect(passed.body).toBe(body);
      return new Response("{}");
    },
    dispatch,
  );
  await guarded("https://api.openai.com/v1/responses", goodOptions);
  expect(dispatch.attempts).toBe(1);
  dispatch.attempts = 0;
  await expect(
    guarded("https://api.openai.com/v1/responses", goodOptions),
  ).rejects.toThrow("Synthetic extraction dispatch rejected");
  expect(dispatch.attempts).toBe(0);
  expect(delegated).toBe(1);
});

test("dispatches once, preserves adapter options, and summarizes failures without content", async () => {
  let calls = 0;
  let seenSignal: AbortSignal | null = null;
  const run = await runSyntheticMemoryExtractionProbe(
    "en_date",
    "test-only-key",
    async (url: r<string>, options: re<RequestInit>) => {
      calls++;
      expect(url).toBe("https://api.openai.com/v1/responses");
      seenSignal = options.signal ?? null;
      expect(options.method).toBe("POST");
      expect(options.redirect).toBe("error");
      return new Response(
        JSON.stringify(
          structuredResponse(
            candidateFor("en_date", expectedCalendar("en_date")),
          ),
        ),
      );
    },
  );
  expect(run.kind).toBe("ready");
  if (run.kind !== "ready") throw new Error("Expected completed fake run");
  expect(calls).toBe(1);
  expect(run.run.dispatches).toBe(1);
  expect(seenSignal).toBeInstanceOf(AbortSignal);
  expect(run.run.grade.structural).toBe("pass");
  const successSummary = summarizeSyntheticMemoryProbe(run.run);
  expect(successSummary).not.toHaveProperty("candidateInvalidReason");

  const rejectedCandidate = {
    ...candidateFor("en_date", expectedCalendar("en_date")),
    sourceRefIds: ["private-runner-candidate-sentinel"],
  };
  const invalidRun = await runSyntheticMemoryExtractionProbe(
    "en_date",
    "test-only-key",
    async () =>
      new Response(JSON.stringify(structuredResponse(rejectedCandidate))),
  );
  expect(invalidRun.kind).toBe("ready");
  if (invalidRun.kind !== "ready")
    throw new Error("Expected recorded invalid candidate run");
  expect(invalidRun.run.dispatches).toBe(1);
  expect(invalidRun.run.result).toMatchObject({
    kind: "invalid_candidate",
    reason: "citation_not_admitted",
    usage: {
      kind: "known",
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
    },
  });
  const invalidSummary = summarizeSyntheticMemoryProbe(invalidRun.run);
  expect(invalidSummary.candidateInvalidReason).toBe("citation_not_admitted");
  expect(JSON.stringify(invalidSummary)).not.toContain(
    "private-runner-candidate-sentinel",
  );

  let failures = 0;
  const failedRun = await runSyntheticMemoryExtractionProbe(
    "ack_null",
    "test-only-key",
    async () => {
      failures++;
      throw new Error("private-fake-provider-body");
    },
  );
  expect(failedRun.kind).toBe("ready");
  if (failedRun.kind !== "ready") throw new Error("Expected recorded fake run");
  expect(failures).toBe(1);
  expect(failedRun.run.dispatches).toBe(1);
  expect(failedRun.run.result.kind).toBe("transport_error");
  const summary = summarizeSyntheticMemoryProbe(failedRun.run);
  expect(summary.usage).toEqual({ kind: "unknown" });
  expect(summary.estimatedCostUsd).toBeNull();
  expect(summary).not.toHaveProperty("candidateInvalidReason");
  expect(JSON.stringify(summary)).not.toContain("private-fake-provider-body");
  expect(JSON.stringify(summary)).not.toContain("test-only-key");
});

test("writes only a private synthetic artifact and preserves accounting on write failure", async () => {
  const fakeRun = await runSyntheticMemoryExtractionProbe(
    "en_date",
    "test-only-key",
    async () =>
      new Response(
        JSON.stringify(
          structuredResponse(
            candidateFor("en_date", expectedCalendar("en_date")),
          ),
        ),
      ),
  );
  if (fakeRun.kind !== "ready") throw new Error("Expected fake run");
  const tempRoot = mkdtempSync(join(tmpdir(), "memory-extraction-probe-"));
  const outputDirectory = join(tempRoot, "artifacts");
  try {
    const artifact = writeSyntheticMemoryProbeArtifact(
      fakeRun.run,
      outputDirectory,
    );
    expect(artifact.kind).toBe("written");
    if (artifact.kind !== "written") throw new Error("Expected artifact");
    const path = join(outputDirectory, artifact.filename);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(outputDirectory).mode & 0o777).toBe(0o700);
    const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
    expect(saved).toMatchObject({
      candidate: { content: "Synthetic supported account for en_date." },
      dispatches: 1,
      usage: {
        kind: "known",
        inputTokens: 100,
        outputTokens: 20,
        totalTokens: 120,
      },
    });
    expect(saved).not.toHaveProperty("candidateInvalidReason");

    const candidateSentinel = "private-artifact-candidate-sentinel";
    const invalidRun = await runSyntheticMemoryExtractionProbe(
      "en_date",
      "test-only-key",
      async () =>
        new Response(
          JSON.stringify(
            structuredResponse({
              ...candidateFor("en_date", expectedCalendar("en_date")),
              sourceRefIds: [candidateSentinel],
            }),
          ),
        ),
    );
    if (invalidRun.kind !== "ready")
      throw new Error("Expected invalid candidate run");
    const invalidArtifact = writeSyntheticMemoryProbeArtifact(
      invalidRun.run,
      outputDirectory,
    );
    if (invalidArtifact.kind !== "written")
      throw new Error("Expected diagnostic artifact");
    const invalidSaved = readFileSync(
      join(outputDirectory, invalidArtifact.filename),
      "utf8",
    );
    expect(JSON.parse(invalidSaved)).toMatchObject({
      kind: "invalid_candidate",
      candidateInvalidReason: "citation_not_admitted",
    });
    expect(invalidSaved).not.toContain(candidateSentinel);

    const blocker = join(tempRoot, "not-a-directory");
    writeFileSync(blocker, "preserve this file");
    const failedArtifact = writeSyntheticMemoryProbeArtifact(
      fakeRun.run,
      blocker,
    );
    expect(failedArtifact).toEqual({ kind: "write_failed" });
    expect(readFileSync(blocker, "utf8")).toBe("preserve this file");
    expect(fakeRun.run.dispatches).toBe(1);
    expect(fakeRun.run.result.usage).toEqual({
      kind: "known",
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
    });
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
