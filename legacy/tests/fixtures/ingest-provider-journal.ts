import {
  closeSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  openSync,
  readFileSync,
  statSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";
import { type } from "arktype";
import { CanonicalUtcInstant } from "../../../packages/contracts/src/memory.js";
import {
  OpaqueId,
  SafeNonnegativeRevision,
} from "../../../packages/contracts/src/source.js";

export const MAX_PROVIDER_JOURNAL_CALLS = 12;
export const MAX_PROVIDER_JOURNAL_RECORDS = 25;
export const MAX_PROVIDER_JOURNAL_BYTES = 128 * 1024;
export const PROVIDER_JOURNAL_BASELINE = {
  knownCalls: 45,
  historicalUnknownCalls: 1,
} as const;

export interface ProviderJournalIdentity {
  device: number;
  inode: number;
}
export interface ProviderJournalUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}
export interface ProviderJournalReservation {
  format: ProviderJournalFormat;
  requestBytes: number;
  resourceHash: string;
  resourceGeneration: number;
}
interface ProviderJournalBaseline {
  knownCalls: number;
  historicalUnknownCalls: number;
}
interface JournalHeader {
  kind: "header";
  version: 1;
  runId: string;
  createdAt: string;
  baseline: ProviderJournalBaseline;
}
interface ReserveEvent extends ProviderJournalReservation {
  kind: "reserve";
  sequence: number;
  callId: number;
  startedAt: string;
}
interface KnownSettlementEvent {
  kind: "settle";
  sequence: number;
  callId: number;
  outcome: "known";
  usage: ProviderJournalUsage;
  settledAt: string;
}
interface UnknownSettlementEvent {
  kind: "settle";
  sequence: number;
  callId: number;
  outcome: "unknown";
  usage: null;
  settledAt: string;
}
type ProviderJournalEvent =
  ReserveEvent | KnownSettlementEvent | UnknownSettlementEvent;

const ProviderFormat = type(
  "'memory_extraction_v2' | 'replyability_v1' | 'reply_suggestion_v1'",
);
const RunId = OpaqueId;
const Digest = type("string").matching(/^[0-9a-f]{64}$/u);
const Identity = type({
  "+": "reject",
  device: SafeNonnegativeRevision,
  inode: SafeNonnegativeRevision,
}).narrow(
  (value: re<ProviderJournalIdentity>) =>
    Number.isSafeInteger(value.device) && Number.isSafeInteger(value.inode),
);
const Baseline = type({
  "+": "reject",
  knownCalls: SafeNonnegativeRevision,
  historicalUnknownCalls: SafeNonnegativeRevision,
}).narrow(
  (value: re<ProviderJournalBaseline>) =>
    value.knownCalls === PROVIDER_JOURNAL_BASELINE.knownCalls &&
    value.historicalUnknownCalls ===
      PROVIDER_JOURNAL_BASELINE.historicalUnknownCalls,
);
const Header = type({
  "+": "reject",
  kind: "'header'",
  version: "1",
  runId: RunId,
  createdAt: CanonicalUtcInstant,
  baseline: Baseline,
});
const Usage = type({
  "+": "reject",
  inputTokens: type("number.integer >= 0").atMost(65_536),
  outputTokens: type("number.integer >= 0").atMost(8_192),
  totalTokens: type("number.integer >= 0").atMost(73_728),
}).narrow(
  (usage: re<ProviderJournalUsage>) =>
    usage.totalTokens === usage.inputTokens + usage.outputTokens,
);
const ReserveRecord = type({
  "+": "reject",
  kind: "'reserve'",
  sequence: type("number.integer >= 1").atMost(24),
  callId: type("number.integer >= 1").atMost(MAX_PROVIDER_JOURNAL_CALLS),
  format: ProviderFormat,
  requestBytes: type("number.integer >= 1").atMost(65_536),
  resourceHash: Digest,
  resourceGeneration: SafeNonnegativeRevision.atLeast(1),
  startedAt: CanonicalUtcInstant,
});
const KnownSettlement = type({
  "+": "reject",
  kind: "'settle'",
  sequence: type("number.integer >= 1").atMost(24),
  callId: type("number.integer >= 1").atMost(MAX_PROVIDER_JOURNAL_CALLS),
  outcome: "'known'",
  usage: Usage,
  settledAt: CanonicalUtcInstant,
});
const UnknownSettlement = type({
  "+": "reject",
  kind: "'settle'",
  sequence: type("number.integer >= 1").atMost(24),
  callId: type("number.integer >= 1").atMost(MAX_PROVIDER_JOURNAL_CALLS),
  outcome: "'unknown'",
  usage: "null",
  settledAt: CanonicalUtcInstant,
});
const Event = ReserveRecord.or(KnownSettlement).or(UnknownSettlement);
const CallIdInput = type("number.integer >= 1").atMost(
  MAX_PROVIDER_JOURNAL_CALLS,
);
const ReservationInput = type({
  "+": "reject",
  format: ProviderFormat,
  requestBytes: type("number.integer >= 1").atMost(65_536),
  resourceHash: Digest,
  resourceGeneration: SafeNonnegativeRevision.atLeast(1),
});
const IdentityInput = type({
  "+": "reject",
  device: SafeNonnegativeRevision,
  inode: SafeNonnegativeRevision,
});

export type ProviderJournalFormat = typeof ProviderFormat.infer;
export interface ProviderJournalCall {
  callId: number;
  format: ProviderJournalFormat;
  requestBytes: number;
  resourceHash: string;
  resourceGeneration: number;
  startedAt: string;
  status: "in_flight" | "known" | "unknown";
  usage: ProviderJournalUsage | null;
  settledAt: string | null;
}
export interface ProviderJournalSnapshot {
  runId: string;
  baseline: typeof PROVIDER_JOURNAL_BASELINE;
  calls: readonly ProviderJournalCall[];
  currentKnownCalls: number;
  currentUnknownCalls: number;
  currentKnownUsage: ProviderJournalUsage;
  hasInFlight: boolean;
  blocksNextGeneration: boolean;
}
export interface ProviderJournalWriter {
  reserve(input: r<ProviderJournalReservation>): number;
  settle(callId: r<number>, usage: r<ProviderJournalUsage> | null): void;
  snapshot(): ProviderJournalSnapshot;
  close(): void;
}

interface LoadedJournal {
  header: JournalHeader;
  events: ProviderJournalEvent[];
  calls: ProviderJournalCall[];
  fileBytes: number;
}

function fail(message: string): never {
  throw new Error(`Provider journal: ${message}`);
}

function sameIdentity(
  left: re<ProviderJournalIdentity>,
  right: re<ProviderJournalIdentity>,
): boolean {
  return left.device === right.device && left.inode === right.inode;
}

function identityFromDescriptor(fd: r<number>): ProviderJournalIdentity {
  const stats = fstatSync(fd);
  if (!stats.isFile()) fail("path is not a regular file");
  return Identity.assert({ device: stats.dev, inode: stats.ino });
}

function checkPathIdentity(
  path: r<string>,
  expected: re<ProviderJournalIdentity>,
  fd?: r<number>,
): void {
  const parsed = IdentityInput.assert(expected);
  const pathStats = statSync(path);
  const pathIdentity = Identity.assert({
    device: pathStats.dev,
    inode: pathStats.ino,
  });
  if (
    !pathStats.isFile() ||
    !sameIdentity(pathIdentity, parsed) ||
    (fd !== undefined && !sameIdentity(identityFromDescriptor(fd), parsed))
  )
    fail("file identity changed");
}

function loadJournal(
  path: r<string>,
  runId: r<string>,
  expectedIdentity: re<ProviderJournalIdentity>,
): LoadedJournal {
  RunId.assert(runId);
  IdentityInput.assert(expectedIdentity);
  const fd = openSync(path, "r");
  try {
    checkPathIdentity(path, expectedIdentity, fd);
    const bytes = readFileSync(fd);
    if (bytes.byteLength > MAX_PROVIDER_JOURNAL_BYTES)
      fail("file exceeds the byte limit");
    const contents = bytes.toString("utf8");
    if (!contents.endsWith("\n")) fail("file is truncated");
    const lines = contents.slice(0, -1).split("\n");
    if (lines.length < 1 || lines.length > MAX_PROVIDER_JOURNAL_RECORDS)
      fail("record count is outside the supported range");
    const parsedLines: unknown[] = [];
    for (const line of lines) {
      try {
        parsedLines.push(JSON.parse(line));
      } catch {
        fail("record is not valid JSON");
      }
    }
    const header = Header.assert(parsedLines[0]) as JournalHeader;
    if (header.runId !== runId) fail("run identity does not match");
    if (
      JSON.stringify(header.baseline) !==
      JSON.stringify(PROVIDER_JOURNAL_BASELINE)
    )
      fail("baseline changed");
    const events: ProviderJournalEvent[] = [];
    const calls: ProviderJournalCall[] = [];
    for (let index = 1; index < parsedLines.length; index++) {
      const event = Event.assert(parsedLines[index]) as ProviderJournalEvent;
      if (event.sequence !== index) fail("event sequence is invalid");
      if (event.kind === "reserve") {
        if (
          event.callId !== calls.length + 1 ||
          calls.length >= MAX_PROVIDER_JOURNAL_CALLS
        )
          fail("call sequence is invalid");
        const prior = calls.at(-1);
        validateResourceProgress(calls, event);
        calls.push({
          callId: event.callId,
          format: event.format,
          requestBytes: event.requestBytes,
          resourceHash: event.resourceHash,
          resourceGeneration: event.resourceGeneration,
          startedAt: event.startedAt,
          status: "in_flight",
          usage: null,
          settledAt: null,
        });
      } else {
        const call = calls[event.callId - 1];
        if (
          call === undefined ||
          call.callId !== event.callId ||
          call.status !== "in_flight"
        )
          fail("settlement does not match one in-flight call");
        call.status = event.outcome;
        call.usage = event.usage;
        call.settledAt = event.settledAt;
      }
      events.push(event);
    }
    return { header, events, calls, fileBytes: bytes.byteLength };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Provider journal:"))
      throw error;
    fail("could not read or validate the file");
  } finally {
    closeSync(fd);
  }
}

function validateResourceProgress(
  priorCalls: r<readonly ProviderJournalCall[]>,
  next: r<ProviderJournalReservation>,
): void {
  const prior = priorCalls.at(-1);
  if (
    prior !== undefined &&
    (next.resourceGeneration < prior.resourceGeneration ||
      (next.resourceGeneration === prior.resourceGeneration &&
        next.resourceHash !== prior.resourceHash) ||
      (next.resourceGeneration > prior.resourceGeneration &&
        next.resourceHash === prior.resourceHash))
  )
    fail("resource hash and generation history is inconsistent");
}

function snapshotFrom(loaded: r<LoadedJournal>): ProviderJournalSnapshot {
  let knownInput = 0;
  let knownOutput = 0;
  let knownTotal = 0;
  let currentKnownCalls = 0;
  let currentUnknownCalls = 0;
  for (const call of loaded.calls) {
    if (call.status === "known" && call.usage !== null) {
      currentKnownCalls++;
      knownInput += call.usage.inputTokens;
      knownOutput += call.usage.outputTokens;
      knownTotal += call.usage.totalTokens;
    } else if (call.status === "unknown") {
      currentUnknownCalls++;
    }
  }
  return {
    runId: loaded.header.runId,
    baseline: PROVIDER_JOURNAL_BASELINE,
    calls: loaded.calls,
    currentKnownCalls,
    currentUnknownCalls,
    currentKnownUsage: {
      inputTokens: knownInput,
      outputTokens: knownOutput,
      totalTokens: knownTotal,
    },
    hasInFlight: loaded.calls.some(
      (call: r<ProviderJournalCall>) => call.status === "in_flight",
    ),
    blocksNextGeneration: loaded.calls.some(
      (call: r<ProviderJournalCall>) => call.status !== "known",
    ),
  };
}

function appendRecord(
  path: r<string>,
  fd: r<number>,
  runId: r<string>,
  identity: re<ProviderJournalIdentity>,
  record: r<ProviderJournalEvent>,
): void {
  Event.assert(record);
  checkPathIdentity(path, identity, fd);
  const loaded = loadJournal(path, runId, identity);
  if (loaded.events.length + 1 >= MAX_PROVIDER_JOURNAL_RECORDS)
    fail("record limit reached");
  const encoded = Buffer.from(`${JSON.stringify(record)}\n`, "utf8");
  if (loaded.fileBytes + encoded.byteLength > MAX_PROVIDER_JOURNAL_BYTES)
    fail("file byte limit would be exceeded");
  const written = writeSync(fd, encoded, 0, encoded.byteLength, null);
  if (written !== encoded.byteLength) fail("append was incomplete");
  fsyncSync(fd);
  checkPathIdentity(path, identity, fd);
}

export function createProviderJournal(
  path: r<string>,
  runId: r<string>,
): ProviderJournalIdentity {
  RunId.assert(runId);
  const header = Header.assert({
    kind: "header",
    version: 1,
    runId,
    createdAt: new Date().toISOString(),
    baseline: PROVIDER_JOURNAL_BASELINE,
  });
  const fd = openSync(path, "wx", 0o600);
  try {
    fchmodSync(fd, 0o600);
    const bytes = Buffer.from(`${JSON.stringify(header)}\n`, "utf8");
    if (bytes.byteLength > MAX_PROVIDER_JOURNAL_BYTES)
      fail("header exceeds the byte limit");
    const written = writeSync(fd, bytes, 0, bytes.byteLength, null);
    if (written !== bytes.byteLength) fail("header write was incomplete");
    fsyncSync(fd);
    const directoryFd = openSync(dirname(path), "r");
    try {
      fsyncSync(directoryFd);
    } finally {
      closeSync(directoryFd);
    }
    return identityFromDescriptor(fd);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Provider journal:"))
      throw error;
    fail("could not create and sync the file");
  } finally {
    closeSync(fd);
  }
}

export function openProviderJournal(
  path: r<string>,
  runId: r<string>,
  expectedIdentity: re<ProviderJournalIdentity>,
): ProviderJournalWriter {
  RunId.assert(runId);
  const identity = Identity.assert(expectedIdentity);
  const initial = loadJournal(path, runId, identity);
  const inheritedPending = initial.calls.some(
    (call: r<ProviderJournalCall>) => call.status !== "known",
  );
  const fd = openSync(path, "a+");
  let closed = false;
  let failureLatched = false;
  const ownedCalls = new Set<number>();

  const requireWritable = (): LoadedJournal => {
    if (closed) fail("writer is closed");
    if (failureLatched)
      fail("writer is latched after an earlier write failure");
    if (inheritedPending)
      fail("inherited in-flight or unknown call blocks dispatch");
    const loaded = loadJournal(path, runId, identity);
    if (
      loaded.calls.some(
        (call: r<ProviderJournalCall>) => call.status === "unknown",
      )
    )
      fail("unknown provider outcome blocks dispatch");
    if (loaded.calls.length >= MAX_PROVIDER_JOURNAL_CALLS)
      fail("current-run call limit reached");
    return loaded;
  };

  try {
    checkPathIdentity(path, identity, fd);
    return {
      reserve(input: r<ProviderJournalReservation>) {
        const validated = ReservationInput.assert(input);
        try {
          const loaded = requireWritable();
          validateResourceProgress(loaded.calls, validated);
          const callId = loaded.calls.length + 1;
          const record = ReserveRecord.assert({
            kind: "reserve",
            sequence: loaded.events.length + 1,
            callId,
            ...validated,
            startedAt: new Date().toISOString(),
          });
          appendRecord(path, fd, runId, identity, record);
          ownedCalls.add(callId);
          return callId;
        } catch (error) {
          failureLatched = true;
          throw error;
        }
      },
      settle(callId: r<number>, usage: r<ProviderJournalUsage> | null) {
        const validCallId = CallIdInput.assert(callId);
        if (closed) fail("writer is closed");
        if (failureLatched)
          fail("writer is latched after an earlier write failure");
        try {
          if (!ownedCalls.has(validCallId))
            fail("call was not reserved by this writer");
          const loaded = loadJournal(path, runId, identity);
          const call = loaded.calls[validCallId - 1];
          if (call?.status !== "in_flight") fail("call is already settled");
          const record =
            usage === null
              ? UnknownSettlement.assert({
                  kind: "settle",
                  sequence: loaded.events.length + 1,
                  callId: validCallId,
                  outcome: "unknown",
                  usage: null,
                  settledAt: new Date().toISOString(),
                })
              : KnownSettlement.assert({
                  kind: "settle",
                  sequence: loaded.events.length + 1,
                  callId: validCallId,
                  outcome: "known",
                  usage,
                  settledAt: new Date().toISOString(),
                });
          appendRecord(path, fd, runId, identity, record);
        } catch (error) {
          failureLatched = true;
          throw error;
        }
      },
      snapshot() {
        if (closed) fail("writer is closed");
        return snapshotFrom(loadJournal(path, runId, identity));
      },
      close() {
        if (!closed) {
          closed = true;
          closeSync(fd);
        }
      },
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

export function readProviderJournalSnapshot(
  path: r<string>,
  runId: r<string>,
  expectedIdentity: re<ProviderJournalIdentity>,
): ProviderJournalSnapshot {
  return snapshotFrom(loadJournal(path, runId, expectedIdentity));
}
