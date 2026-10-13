import {
  CommitJob,
  CommitJobResult,
  commitResultValue,
} from "@common/contracts/http/internal/commit";
import { MAX_MEMORY_CONTENT_BYTES } from "@common/contracts/memory";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";
import {
  commitRequest,
  fakeExtraction,
  windowSources,
} from "../../support/commit-results";

const window = {
  chatKey: "c".repeat(64),
  fromSeq: 1,
  throughSeq: 4,
  messageCount: 4,
  digest: "d".repeat(64),
};
const sources = windowSources(window);
const results = fakeExtraction(window, sources, "unit");
const lease = { leaseGeneration: 1, fenceGeneration: 1 };
const valid = commitRequest(window, lease, results);
const timed = {
  memory: 0,
  kind: "instant" as const,
  previousEntryId: null,
  fromAt: "2026-10-20T08:30:00.000Z",
  toAt: "2026-10-20T08:30:00.000Z",
  timeZone: "Asia/Kuala_Lumpur",
  timeZoneSource: { sourceMessageId: "m-1", revision: "original" },
};

test("a window's results with consistent links are a valid commit", () => {
  expect(CommitJob.allows(valid)).toBe(true);
  expect(
    CommitJob.allows({ ...valid, calendar: [...valid.calendar, timed] }),
  ).toBe(true);
  // An empty window result is a commit too: it records the receipt.
  expect(
    CommitJob.allows(
      commitRequest(window, lease, {
        ...results,
        memories: [],
        citations: [],
        calendar: [],
        replyability: [],
        usage: [],
      }),
    ),
  ).toBe(true);
});

test("a commit may carry its extraction counts: content-free, by known reason, outside the result digest", () => {
  const extraction = {
    mediaSkipped: 2,
    textTruncated: 1,
    rejected: { citation_not_admitted: 1, over_limit: 3 },
  };
  const counted = { ...valid, extraction };
  expect(CommitJob.allows(counted)).toBe(true);
  // The counts do not change what the receipt's digest covers.
  expect(commitResultValue(counted)).toEqual(commitResultValue(valid));
  for (const refused of [
    { ...extraction, rejected: { invented_reason: 1 } },
    { ...extraction, rejected: { over_limit: -1 } },
    { ...extraction, note: "the model said" },
    { rejected: {} },
  ])
    expect(CommitJob.allows({ ...valid, extraction: refused })).toBe(false);
});

test("every new memory carries one vector of the stated width, and a commit without memories carries none", () => {
  const embeddings = valid.embeddings!;
  expect(embeddings.vectors).toHaveLength(valid.memories.length);
  const { embeddings: _omitted, ...withoutEmbeddings } = valid;
  const vector = embeddings.vectors[0]!;
  for (const invalid of [
    // memories without vectors
    withoutEmbeddings,
    // one vector short
    { ...valid, embeddings: { ...embeddings, vectors: [] } },
    // a vector of another width than stated
    { ...valid, embeddings: { ...embeddings, dims: embeddings.dims - 1 } },
    // not base64
    {
      ...valid,
      embeddings: {
        ...embeddings,
        vectors: [`!${vector.slice(1)}`, ...embeddings.vectors.slice(1)],
      },
    },
    // wider than any embedding model the API accepts
    { ...valid, embeddings: { ...embeddings, dims: 1537 } },
    // vectors without memories
    {
      ...valid,
      memories: [],
      citations: [],
      calendar: [],
    },
  ])
    expect(CommitJob.allows(invalid)).toBe(false);
});

test("every link names a listed source and a memory of the commit", () => {
  const citation = valid.citations[0]!;
  for (const invalid of [
    // a citation of a message the window does not list
    { ...valid, citations: [{ ...citation, sourceMessageId: "m-99" }] },
    // a citation of a memory index past the list
    { ...valid, citations: [...valid.citations, { ...citation, memory: 9 }] },
    // a memory with no citation
    { ...valid, citations: valid.citations.slice(1) },
    // timezone evidence the memory does not cite
    {
      ...valid,
      calendar: [
        {
          ...timed,
          timeZoneSource: { sourceMessageId: "m-4", revision: "original" },
        },
      ],
    },
    // a target that is not a listed message
    { ...valid, replyability: [{ sourceMessageId: "m-99" }] },
    // the same source listed twice
    { ...valid, sourceMessages: [...valid.sourceMessages, sources[0]] },
    // the same citation twice
    { ...valid, citations: [...valid.citations, citation] },
    // options for a message that is not flagged replyable
    {
      ...valid,
      suggestions: [
        {
          sourceMessageId: "m-1",
          groupId: "group-1",
          modelRev: "model",
          promptRev: "prompt",
          accessEpoch: 0,
          options: [{ text: "Yes" }],
          coverage: {
            owners: 1,
            ownersSearched: 1,
            timedOut: 0,
            truncated: false,
          },
          dependencies: [],
        },
      ],
    },
  ])
    expect(CommitJob.allows(invalid)).toBe(false);
});

test("commit sections keep the legacy candidate bounds and carry no raw content fields", () => {
  const memory = valid.memories[0]!;
  for (const invalid of [
    {
      ...valid,
      memories: [
        { ...memory, content: "x".repeat(MAX_MEMORY_CONTENT_BYTES + 1) },
      ],
    },
    { ...valid, memories: [{ ...memory, content: " " }] },
    {
      ...valid,
      memories: [{ ...memory, sourceEndAt: memory.sourceStartAt }],
    },
    {
      ...valid,
      sourceMessages: valid.sourceMessages.map((source) => ({
        ...source,
        text: "message content",
      })),
    },
    { ...valid, extractionKey: "not-a-digest" },
    { ...valid, unexpected: true },
  ])
    expect(CommitJob.allows(invalid)).toBe(false);
});

test("commit answers parse with parseResponse and tolerate later kinds", () => {
  for (const kind of [
    "committed",
    "already_committed",
    "stale_fence",
    "lost",
  ] as const)
    expect(parseResponse(CommitJobResult, { kind })).toEqual({ kind });
  expect(parseResponse(CommitJobResult, { kind: "later_kind" })).toEqual({
    kind: "unsupported",
  });
});
