import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import {
  appendFileSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  createProviderJournal,
  MAX_PROVIDER_JOURNAL_BYTES,
  MAX_PROVIDER_JOURNAL_CALLS,
  MAX_PROVIDER_JOURNAL_RECORDS,
  openProviderJournal,
  readProviderJournalSnapshot,
  type ProviderJournalIdentity,
  type ProviderJournalWriter,
} from "../fixtures/ingest-provider-journal.js";

const directories: string[] = [];
const writers: ProviderJournalWriter[] = [];
const runId = "b".repeat(64);
const usage = { inputTokens: 17, outputTokens: 5, totalTokens: 22 };
const generationOne = {
  format: "memory_extraction_v2" as const,
  requestBytes: 1_024,
  resourceHash: "a".repeat(64),
  resourceGeneration: 1,
};

afterEach(() => {
  for (const writer of writers) writer.close();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  writers.length = 0;
  directories.length = 0;
});

async function journalPath(): Promise<string> {
  const directory = await makeTempDir("telephone-provider-journal-");
  directories.push(directory);
  return join(directory, "provider.jsonl");
}

function create(
  path: r<string>,
  id: r<string> = runId,
): ProviderJournalIdentity {
  return createProviderJournal(path, id);
}

function open(
  path: r<string>,
  identity: r<ProviderJournalIdentity>,
  id: r<string> = runId,
): ProviderJournalWriter {
  const writer = openProviderJournal(path, id, identity);
  writers.push(writer);
  return writer;
}

test("append-only records preserve baseline separately and support concurrent interleaved settlements across generations", async () => {
  const path = await journalPath();
  const identity = create(path);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  let writer = open(path, identity);
  expect(writer.snapshot()).toMatchObject({
    runId,
    baseline: { knownCalls: 45, historicalUnknownCalls: 1 },
    currentKnownCalls: 0,
    currentUnknownCalls: 0,
    currentKnownUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  });
  const extraProperties: typeof generationOne & { extra: string } = {
    ...generationOne,
    extra: "payload",
  };
  expect(() => writer.reserve(extraProperties)).toThrow();

  const first = writer.reserve(generationOne);
  const second = writer.reserve({
    ...generationOne,
    format: "replyability_v1",
  });
  expect(writer.snapshot().hasInFlight).toBe(true);
  writer.settle(second, usage);
  writer.settle(first, { inputTokens: 3, outputTokens: 2, totalTokens: 5 });
  expect(writer.snapshot()).toMatchObject({
    currentKnownCalls: 2,
    currentUnknownCalls: 0,
    currentKnownUsage: { inputTokens: 20, outputTokens: 7, totalTokens: 27 },
    blocksNextGeneration: false,
  });
  writer.close();
  const snapshot = readProviderJournalSnapshot(path, runId, identity);
  expect(snapshot.baseline).toEqual({
    knownCalls: 45,
    historicalUnknownCalls: 1,
  });
  expect(
    snapshot.calls.map((call: r<{ callId: number; status: string }>) => [
      call.callId,
      call.status,
    ]),
  ).toEqual([
    [1, "known"],
    [2, "known"],
  ]);

  writer = open(path, identity);
  const third = writer.reserve({
    format: "reply_suggestion_v1",
    requestBytes: 2_048,
    resourceHash: "c".repeat(64),
    resourceGeneration: 2,
  });
  writer.settle(third, usage);
  expect(writer.snapshot().currentKnownCalls).toBe(3);
  expect(writer.snapshot().currentKnownUsage.totalTokens).toBe(49);
});

test("call, record, and byte caps stop dispatch before a thirteenth provider request", async () => {
  const path = await journalPath();
  const identity = create(path);
  const writer = open(path, identity);
  for (let index = 0; index < MAX_PROVIDER_JOURNAL_CALLS; index++) {
    const callId = writer.reserve(generationOne);
    writer.settle(callId, usage);
  }
  expect(writer.snapshot().currentKnownCalls).toBe(12);
  expect(() => writer.reserve(generationOne)).toThrow("call limit reached");
  const contents = readFileSync(path);
  expect(contents.byteLength).toBeLessThanOrEqual(MAX_PROVIDER_JOURNAL_BYTES);
  expect(contents.toString("utf8").trimEnd().split("\n")).toHaveLength(
    MAX_PROVIDER_JOURNAL_RECORDS,
  );
});

test("inherited in-flight and unknown work blocks later generations without inventing usage", async () => {
  const inFlightPath = await journalPath();
  const inFlightIdentity = create(inFlightPath);
  let writer = open(inFlightPath, inFlightIdentity);
  writer.reserve(generationOne);
  writer.close();
  writer = open(inFlightPath, inFlightIdentity);
  expect(writer.snapshot().hasInFlight).toBe(true);
  expect(() => writer.reserve(generationOne)).toThrow("inherited in-flight");

  const unknownPath = await journalPath();
  const unknownIdentity = create(unknownPath);
  let unknownWriter = open(unknownPath, unknownIdentity);
  const callId = unknownWriter.reserve(generationOne);
  unknownWriter.settle(callId, null);
  expect(unknownWriter.snapshot()).toMatchObject({
    baseline: { knownCalls: 45, historicalUnknownCalls: 1 },
    currentKnownCalls: 0,
    currentUnknownCalls: 1,
    currentKnownUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    blocksNextGeneration: true,
  });
  expect(() => unknownWriter.reserve(generationOne)).toThrow(
    "unknown provider outcome",
  );
  unknownWriter.close();
  unknownWriter = open(unknownPath, unknownIdentity);
  expect(() => unknownWriter.reserve(generationOne)).toThrow(
    "inherited in-flight or unknown",
  );
});

test("open validates run identity, complete JSONL records, transitions, and original inode", async () => {
  const wrongRunPath = await journalPath();
  const wrongRunIdentity = create(wrongRunPath);
  expect(() => open(wrongRunPath, wrongRunIdentity, "another-run")).toThrow(
    "run identity",
  );

  const truncatedPath = await journalPath();
  const truncatedIdentity = create(truncatedPath);
  const truncated = readFileSync(truncatedPath, "utf8");
  truncateSync(truncatedPath, Buffer.byteLength(truncated) - 1);
  expect(() =>
    readProviderJournalSnapshot(truncatedPath, runId, truncatedIdentity),
  ).toThrow("truncated");

  const corruptPath = await journalPath();
  const corruptIdentity = create(corruptPath);
  appendFileSync(corruptPath, '{"kind":"reserve","extra":true}\n');
  expect(() => open(corruptPath, corruptIdentity)).toThrow();

  const replacedPath = await journalPath();
  const replacedIdentity = create(replacedPath);
  const archivedPath = replacedPath + ".original";
  renameSync(replacedPath, archivedPath);
  createProviderJournal(replacedPath, runId);
  expect(() => open(replacedPath, replacedIdentity)).toThrow(
    "file identity changed",
  );
});

test("uncertain settlement write failure latches the writer even after the path returns", async () => {
  const path = await journalPath();
  const identity = create(path);
  const writer = open(path, identity);
  const callId = writer.reserve(generationOne);
  const directory = dirname(path);
  const movedDirectory = directory + ".moved";
  renameSync(directory, movedDirectory);
  expect(() => writer.settle(callId, usage)).toThrow();
  renameSync(movedDirectory, directory);
  expect(() => writer.reserve(generationOne)).toThrow("latched");
  expect(writer.snapshot().calls[0]?.status).toBe("in_flight");
});

test("resource hash and generation history rejects changed, decreasing, and reused generations", async () => {
  const changedHashPath = await journalPath();
  const changedHashIdentity = create(changedHashPath);
  const changedHashWriter = open(changedHashPath, changedHashIdentity);
  changedHashWriter.reserve(generationOne);
  expect(() =>
    changedHashWriter.reserve({
      ...generationOne,
      resourceHash: "d".repeat(64),
    }),
  ).toThrow("resource hash and generation");

  const decreasingPath = await journalPath();
  const decreasingIdentity = create(decreasingPath);
  const decreasingWriter = open(decreasingPath, decreasingIdentity);
  decreasingWriter.reserve({
    ...generationOne,
    resourceHash: "c".repeat(64),
    resourceGeneration: 2,
  });
  expect(() =>
    decreasingWriter.reserve({
      ...generationOne,
      resourceHash: "d".repeat(64),
    }),
  ).toThrow("resource hash and generation");

  const reusedHashPath = await journalPath();
  const reusedHashIdentity = create(reusedHashPath);
  const reusedHashWriter = open(reusedHashPath, reusedHashIdentity);
  reusedHashWriter.reserve(generationOne);
  expect(() =>
    reusedHashWriter.reserve({
      ...generationOne,
      resourceGeneration: 2,
    }),
  ).toThrow("resource hash and generation");
});
