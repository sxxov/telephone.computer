import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CalendarCandidate } from "@telephone/contracts/memory";
import {
  admitMemoryExtractionPacket,
  type MemoryExtractionMaterial,
  type MemoryExtractionPacket,
} from "../../packages/memory/src/extraction-packet.js";
import {
  EXTRACTION_DEADLINE_MS,
  buildOpenAIMemoryRequest,
  extractOpenAIMemory,
  OPENAI_EXTRACTION_MODEL,
  OPENAI_EXTRACTION_PROMPT,
  type OpenAIMemoryExtractionResult,
} from "../../packages/memory/src/openai-extraction.js";
import type { MemoryCandidateJob } from "../../packages/memory/src/validate.js";
import type { OpenAIRequest } from "../../packages/suggest/src/openai-responses.js";

export const SYNTHETIC_MEMORY_SELECTORS = [
  "en_date",
  "zh_range",
  "ms_range",
  "update_cancel",
  "unzoned",
  "relative_ambiguous",
  "dst_fold",
  "dst_gap",
  "ack_null",
] as const;
export type SyntheticMemorySelector =
  (typeof SYNTHETIC_MEMORY_SELECTORS)[number];
const CORPUS_VERSION = "memory-extraction-probe-v1";
const MAX_PROBE_REQUEST_BYTES = 16 * 1024;

interface FixtureManifest {
  text: string;
  sourceBytes: number;
  sourceHash: string;
  packetHash: string;
  requestBytes: number;
  requestHash: string;
}

const FIXTURES: Record<SyntheticMemorySelector, FixtureManifest> = {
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
};

export interface SyntheticMemoryPreflight {
  selector: SyntheticMemorySelector;
  corpusVersion: typeof CORPUS_VERSION;
  sourceHash: string;
  packetHash: string;
  requestHash: string;
  requestBytes: number;
  model: typeof OPENAI_EXTRACTION_MODEL;
  promptVersion: typeof OPENAI_EXTRACTION_PROMPT;
}

export function prepareSyntheticMemoryExtractionProbe(selector: string):
  | {
      kind: "ready";
      packet: MemoryExtractionPacket;
      preflight: SyntheticMemoryPreflight;
    }
  | { kind: "invalid_fixture" | "manifest_mismatch" } {
  const selected = SYNTHETIC_MEMORY_SELECTORS.find(
    (allowed: r<SyntheticMemorySelector>) => allowed === selector,
  );
  if (selected === undefined) return { kind: "invalid_fixture" };
  const fixture = FIXTURES[selected];
  if (
    Buffer.byteLength(fixture.text, "utf8") !== fixture.sourceBytes ||
    createHash("sha256").update(fixture.text).digest("hex") !==
      fixture.sourceHash
  )
    return { kind: "manifest_mismatch" };
  const chat = {
    network: "whatsapp" as const,
    accountId: "synthetic-account",
    conversationId: "synthetic-chat",
  };
  const scope = { connectionId: "synthetic-connection", chat };
  const evidence: MemoryCandidateJob["admittedEvidence"][number] = {
    sourceRefId: `source-${selected}`,
    ...scope,
    occurredAt: "2026-09-30T01:00:00.000Z",
    primary: true,
  };
  const job: MemoryCandidateJob = {
    ...scope,
    sourceStartAt: "2026-09-30T00:00:00.000Z",
    sourceEndAt: "2026-10-01T00:00:00.000Z",
    admittedEvidence: [evidence],
    supersedableMemories: [],
    admittedCalendarEntries: [],
  };
  const material: MemoryExtractionMaterial = {
    completeForJob: true,
    sources: [{ ...evidence, normalizedText: fixture.text }],
    memories: [],
    calendarEntries: [],
  };
  if (selected === "update_cancel") {
    job.supersedableMemories = [{ id: "prior-memory", ...scope }];
    job.admittedCalendarEntries = [
      { id: "prior-workshop", memoryId: "prior-memory", ...scope },
      { id: "prior-registration", memoryId: "prior-memory", ...scope },
    ];
    material.memories.push({
      id: "prior-memory",
      ...scope,
      content:
        "The workshop is on 2026-10-05 from 10:00 to 11:00 UTC+08:00. Registration is on 2026-10-04; no time is specified.",
      recordedAt: "2026-09-29T01:05:00.000Z",
      sourceStartAt: "2026-09-29T00:00:00.000Z",
      sourceEndAt: "2026-09-30T00:00:00.000Z",
      extractionVersion: "synthetic-prior-v1",
      sourceRefIds: ["historical-source"],
      superseded: false,
      sourceInvalid: false,
      calendarHeadIds: ["prior-workshop", "prior-registration"],
    });
    material.calendarEntries.push(
      {
        id: "prior-workshop",
        memoryId: "prior-memory",
        ...scope,
        value: {
          kind: "range",
          previousEntryId: null,
          fromAt: "2026-10-05T02:00:00.000Z",
          toAt: "2026-10-05T03:00:00.000Z",
          timeZone: "+08:00",
          timeZoneSourceRefId: "historical-source",
        },
      },
      {
        id: "prior-registration",
        memoryId: "prior-memory",
        ...scope,
        value: {
          kind: "date",
          previousEntryId: null,
          fromDate: "2026-10-04",
          toDate: "2026-10-05",
        },
      },
    );
  }
  const admitted = admitMemoryExtractionPacket(job, material);
  if (admitted.kind !== "ready") return { kind: "manifest_mismatch" };
  const packetHash = createHash("sha256")
    .update(JSON.stringify(admitted.packet))
    .digest("hex");
  const built = buildOpenAIMemoryRequest(admitted.packet);
  if (built.kind !== "ready") return { kind: "manifest_mismatch" };
  const body = JSON.stringify(built.request);
  const requestBytes = Buffer.byteLength(body, "utf8");
  const requestHash = createHash("sha256").update(body).digest("hex");
  if (
    packetHash !== fixture.packetHash ||
    requestHash !== fixture.requestHash ||
    requestBytes !== fixture.requestBytes ||
    requestBytes > MAX_PROBE_REQUEST_BYTES
  )
    return { kind: "manifest_mismatch" };
  return {
    kind: "ready",
    packet: admitted.packet,
    preflight: {
      selector: selected,
      corpusVersion: CORPUS_VERSION,
      sourceHash: fixture.sourceHash,
      packetHash,
      requestHash,
      requestBytes,
      model: OPENAI_EXTRACTION_MODEL,
      promptVersion: OPENAI_EXTRACTION_PROMPT,
    },
  };
}

export interface SyntheticMemoryDispatch {
  attempts: number;
}

export function guardSyntheticMemoryProbeTransport(
  preflight: r<SyntheticMemoryPreflight>,
  transport: r<OpenAIRequest>,
  dispatch: wr<SyntheticMemoryDispatch>,
): OpenAIRequest {
  const requestHash = FIXTURES[preflight.selector].requestHash;
  let attempted = false;
  dispatch.attempts = 0;
  return async (url: r<string>, options: re<RequestInit>) => {
    if (
      attempted ||
      url !== "https://api.openai.com/v1/responses" ||
      options.method !== "POST" ||
      typeof options.body !== "string" ||
      Buffer.byteLength(options.body, "utf8") > MAX_PROBE_REQUEST_BYTES ||
      createHash("sha256").update(options.body).digest("hex") !== requestHash
    )
      throw new Error("Synthetic extraction dispatch rejected");
    attempted = true;
    dispatch.attempts = 1;
    return transport(url, options);
  };
}

export interface SyntheticMemoryGrade {
  protocol: "pass" | "unavailable";
  structural: "pass" | "fail" | "unavailable";
  manual: "manual_review_pending" | "unavailable";
}

function calendarKey(value: r<CalendarCandidate>): string {
  switch (value.kind) {
    case "date":
      return JSON.stringify([
        value.kind,
        value.previousEntryId,
        value.fromDate,
        value.toDate,
      ]);
    case "instant":
    case "range":
      return JSON.stringify([
        value.kind,
        value.previousEntryId,
        value.fromAt,
        value.toAt,
        value.timeZone,
        value.timeZoneSourceRefId,
      ]);
    case "cancel":
      return JSON.stringify([value.kind, value.previousEntryId]);
  }
}

export function gradeSyntheticMemoryExtraction(
  selector: SyntheticMemorySelector,
  result: r<OpenAIMemoryExtractionResult>,
): SyntheticMemoryGrade {
  if (result.kind !== "candidate" && result.kind !== "no_candidate") {
    return {
      protocol: "unavailable",
      structural: "unavailable",
      manual: "unavailable",
    };
  }
  if (result.kind === "no_candidate" || selector === "ack_null") {
    return {
      protocol: "pass",
      structural:
        result.kind === "no_candidate" && selector === "ack_null"
          ? "pass"
          : "fail",
      manual: "manual_review_pending",
    };
  }
  const candidate = result.candidate;
  const sourceId = `source-${selector}`;
  const expected: CalendarCandidate[] = [];
  switch (selector) {
    case "en_date":
      expected.push({
        kind: "date",
        previousEntryId: null,
        fromDate: "2026-10-05",
        toDate: "2026-10-06",
      });
      break;
    case "zh_range":
    case "ms_range":
    case "update_cancel":
      expected.push({
        kind: "range",
        previousEntryId: selector === "update_cancel" ? "prior-workshop" : null,
        fromAt:
          selector === "zh_range"
            ? "2026-10-05T02:00:00.000Z"
            : "2026-10-06T06:00:00.000Z",
        toAt:
          selector === "zh_range"
            ? "2026-10-05T03:00:00.000Z"
            : "2026-10-06T07:00:00.000Z",
        timeZone: "+08:00",
        timeZoneSourceRefId: sourceId,
      });
      if (selector === "update_cancel")
        expected.push({
          kind: "cancel",
          previousEntryId: "prior-registration",
        });
      break;
  }
  const actualKeys = candidate.calendar.map(calendarKey).sort();
  const expectedKeys = expected.map(calendarKey).sort();
  const sourceMatches =
    candidate.sourceRefIds.length === 1 &&
    candidate.sourceRefIds[0] === sourceId;
  const supersessionMatches =
    selector === "update_cancel"
      ? candidate.supersedesIds.length === 1 &&
        candidate.supersedesIds[0] === "prior-memory"
      : candidate.supersedesIds.length === 0;
  return {
    protocol: "pass",
    structural:
      sourceMatches &&
      supersessionMatches &&
      actualKeys.length === expectedKeys.length &&
      actualKeys.every(
        (key: r<string>, index: r<number>) => key === expectedKeys[index],
      )
        ? "pass"
        : "fail",
    manual: "manual_review_pending",
  };
}

export interface SyntheticMemoryProbeRun {
  preflight: SyntheticMemoryPreflight;
  dispatches: number;
  elapsedMs: number;
  result: OpenAIMemoryExtractionResult;
  grade: SyntheticMemoryGrade;
  estimatedCostUsd: number | null;
}

export async function runSyntheticMemoryExtractionProbe(
  selector: string,
  apiKey: string,
  transport: r<OpenAIRequest> = fetch,
): Promise<
  | { kind: "ready"; run: SyntheticMemoryProbeRun }
  | { kind: "invalid_fixture" | "manifest_mismatch" }
> {
  const prepared = prepareSyntheticMemoryExtractionProbe(selector);
  if (prepared.kind !== "ready") return prepared;
  const dispatch = { attempts: 0 };
  const guarded = guardSyntheticMemoryProbeTransport(
    prepared.preflight,
    transport,
    dispatch,
  );
  const startedAt = performance.now();
  const result = await extractOpenAIMemory(
    prepared.packet,
    apiKey,
    performance.now() + EXTRACTION_DEADLINE_MS,
    guarded,
  );
  return {
    kind: "ready",
    run: {
      preflight: prepared.preflight,
      dispatches: dispatch.attempts,
      elapsedMs: Math.round(performance.now() - startedAt),
      result,
      grade: gradeSyntheticMemoryExtraction(
        prepared.preflight.selector,
        result,
      ),
      estimatedCostUsd:
        result.usage.kind === "known"
          ? (result.usage.inputTokens * 0.125 +
              result.usage.outputTokens * 0.5) /
            1_000_000
          : null,
    },
  };
}

export function summarizeSyntheticMemoryProbe(run: r<SyntheticMemoryProbeRun>) {
  return {
    ...run.preflight,
    dispatches: run.dispatches,
    elapsedMs: run.elapsedMs,
    kind: run.result.kind,
    usage: { ...run.result.usage },
    grade: { ...run.grade },
    estimatedCostUsd: run.estimatedCostUsd,
    costEstimateNote:
      "Standard short-context text; all input charged at cache-write rate. Not invoice proof.",
    ...(run.result.kind === "http_error" ? { status: run.result.status } : {}),
    ...(run.result.kind === "invalid_candidate"
      ? { candidateInvalidReason: run.result.reason }
      : {}),
  };
}

export function writeSyntheticMemoryProbeArtifact(
  run: r<SyntheticMemoryProbeRun>,
  directory: string,
): { kind: "written"; filename: string } | { kind: "write_failed" } {
  const filename = `memory-extraction-${run.preflight.selector}-${randomUUID()}.json`;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(directory, filename),
      JSON.stringify({
        ...summarizeSyntheticMemoryProbe(run),
        ...(run.result.kind === "candidate"
          ? { candidate: run.result.candidate }
          : run.result.kind === "no_candidate"
            ? { candidate: null }
            : {}),
      }),
      { flag: "wx", mode: 0o600 },
    );
    return { kind: "written", filename };
  } catch {
    return { kind: "write_failed" };
  }
}

async function runProbe(): Promise<void> {
  const selector = process.argv[2];
  if (process.argv.length !== 3 || selector === undefined) {
    console.log(JSON.stringify({ kind: "invalid_fixture" }));
    process.exitCode = 1;
    return;
  }
  const prepared = prepareSyntheticMemoryExtractionProbe(selector);
  if (prepared.kind !== "ready") {
    console.log(JSON.stringify(prepared));
    process.exitCode = 1;
    return;
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey === undefined || apiKey.length === 0) {
    console.log(JSON.stringify({ kind: "missing_api_key" }));
    process.exitCode = 1;
    return;
  }
  const result = await runSyntheticMemoryExtractionProbe(selector, apiKey);
  if (result.kind !== "ready") {
    console.log(JSON.stringify(result));
    process.exitCode = 1;
    return;
  }
  const artifact = writeSyntheticMemoryProbeArtifact(
    result.run,
    join("docs", "scratch", "openai-validation"),
  );
  console.log(
    JSON.stringify({ ...summarizeSyntheticMemoryProbe(result.run), artifact }),
  );
  if (result.run.grade.structural !== "pass" || artifact.kind !== "written")
    process.exitCode = 1;
}

if (import.meta.main) await runProbe();
