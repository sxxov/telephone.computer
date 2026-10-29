import {
  CheckpointJob,
  ClaimJobResult,
  CompleteJob,
  FailJob,
  HeartbeatJob,
  HeartbeatJobResult,
  LeaseResult,
  RedeemStreamTicket,
  RedeemStreamTicketResult,
} from "@common/contracts/http/internal/jobs";
import {
  IssueStreamTicketResult,
  JobStreamRefusal,
  StreamTicket,
} from "@common/contracts/http/stream";
import {
  MAX_FRAME_EVENTS,
  MAX_WINDOW_PARTICIPANTS,
} from "@common/contracts/limits";
import { MAX_LOCAL_TEXT_LENGTH } from "@common/contracts/connector";
import { parseResponse } from "@common/contracts/parse-response";
import {
  DeviceFrame,
  SourceMessageEvent,
  WorkerFrame,
} from "@common/contracts/ws/job-stream";
import { type } from "arktype";
import { describe, expect, test } from "bun:test";
import {
  CONTEXT_SCOPE,
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

const accepts = (
  schema: Readonly<{ allows: (value: unknown) => boolean }>,
  value: unknown,
) => expect(schema.allows(value)).toBe(true);
const rejects = (
  schema: Readonly<{ allows: (value: unknown) => boolean }>,
  value: unknown,
) => expect(schema.allows(value)).toBe(false);

const message = syntheticEvents(1)[0]!;
const source = message.source;
const begin = windowBegin(windowDescriptor(syntheticEvents(3)));

describe("source message events", () => {
  test("messages, edits and deletes are accepted with their legacy bounds", () => {
    accepts(SourceMessageEvent, message);
    accepts(SourceMessageEvent, {
      ...message,
      replyTo: { chat: source.chat, messageId: "m0" },
      mediaHandle: "h",
    });
    accepts(SourceMessageEvent, {
      kind: "edit",
      sequence: 2,
      eventId: "e",
      observedAt: "2026-10-12T00:00:00.123Z",
      source: { ...source, revisionId: "r" },
      text: "t",
    });
    accepts(SourceMessageEvent, {
      kind: "delete_part",
      sequence: 3,
      eventId: "d",
      observedAt: null,
      source,
    });
    accepts(SourceMessageEvent, {
      kind: "delete_message",
      sequence: 4,
      eventId: "d",
      observedAt: null,
      source: { chat: source.chat, messageId: "m" },
    });
  });

  test("sequences, instants, text length, undeclared keys and original times are checked", () => {
    for (const invalid of [
      { sequence: 0 },
      { sequence: 1.5 },
      { sequence: "1" },
      { observedAt: "2026-10-12" },
      { sourceTimestamp: "2026-02-30T00:00:00Z" },
      { text: "x".repeat(MAX_LOCAL_TEXT_LENGTH + 1) },
      { extra: true },
      { source: { ...source, revisionId: "r" } },
      // Only WhatsApp carries an original time, and it equals the source timestamp.
      { originalMessageAt: "2026-10-11T00:00:00Z" },
      {
        source: { ...source, chat: { ...source.chat, network: "instagram" } },
        originalMessageAt: message.sourceTimestamp,
      },
    ])
      rejects(SourceMessageEvent, { ...message, ...invalid });
    accepts(SourceMessageEvent, {
      ...message,
      originalMessageAt: message.sourceTimestamp,
    });
    rejects(SourceMessageEvent, {
      kind: "edit",
      sequence: 2,
      eventId: "e",
      observedAt: null,
      source,
    });
    rejects(SourceMessageEvent, {
      kind: "delete_part",
      sequence: 3,
      eventId: "d",
      observedAt: null,
      source: { chat: source.chat, messageId: "m" },
    });
  });
});

describe("device frames", () => {
  test("window_begin carries the descriptor, self ids, bounded participants and the context scope", () => {
    accepts(DeviceFrame, begin);
    for (const invalid of [
      { throughSeq: 0, fromSeq: 1 },
      { digest: "A".repeat(64) },
      { chatKey: "short" },
      {
        participants: Array.from(
          { length: MAX_WINDOW_PARTICIPANTS + 1 },
          (_, index) => ({ senderId: `s${index}`, displayName: "n" }),
        ),
      },
      { selfSenderIds: [""] },
      { contextScope: { ...CONTEXT_SCOPE, connectionId: "short" } },
      { extra: 1 },
    ])
      rejects(DeviceFrame, { ...begin, ...invalid });
  });

  test("events frames hold 1 to MAX_FRAME_EVENTS events", () => {
    accepts(DeviceFrame, {
      kind: "events",
      sourceMessageEvents: syntheticEvents(MAX_FRAME_EVENTS),
    });
    rejects(DeviceFrame, {
      kind: "events",
      sourceMessageEvents: syntheticEvents(MAX_FRAME_EVENTS + 1),
    });
    rejects(DeviceFrame, { kind: "events", sourceMessageEvents: [] });
  });

  test("attachment frames name an event, a bare media type, a positive size and a SHA-256; binary chunks carry the bytes", () => {
    const attachment = {
      kind: "attachment_begin",
      eventId: "event-2",
      mime: "audio/ogg",
      bytes: 1024,
      digest: "a".repeat(64),
    };
    accepts(DeviceFrame, attachment);
    accepts(DeviceFrame, { ...attachment, mime: "image/svg+xml" });
    for (const invalid of [
      { mime: "audio/ogg; codecs=opus" },
      { mime: "Audio/OGG" },
      { mime: "audio" },
      { bytes: 0 },
      { bytes: 1.5 },
      { digest: "A".repeat(64) },
      { eventId: "" },
      // No base64 bytes in JSON.
      { data: "AAAA" },
    ])
      rejects(DeviceFrame, { ...attachment, ...invalid });
    accepts(DeviceFrame, { kind: "attachment_end" });
    rejects(DeviceFrame, { kind: "attachment_end", eventId: "event-2" });
  });

  test("window_end, context_result and draft frames are closed", () => {
    accepts(DeviceFrame, { kind: "window_end" });
    rejects(DeviceFrame, { kind: "window_end", count: 1 });
    accepts(DeviceFrame, {
      kind: "draft",
      draftRevision: 2,
      text: "draft",
      instruction: "shorter",
    });
    rejects(DeviceFrame, {
      kind: "draft",
      draftRevision: -1,
      text: "draft",
      instruction: "shorter",
    });
    rejects(DeviceFrame, {
      kind: "context_result",
      callId: "bad id!",
      result: {},
    });
    rejects(DeviceFrame, {
      kind: "context_result",
      callId: "call-1",
      result: { status: "ok" },
    });
  });
});

describe("worker frames", () => {
  test("every worker frame kind parses, and devices tolerate a frame kind they do not know", () => {
    for (const frame of [
      { kind: "ready" },
      { kind: "ack", throughSeq: 100 },
      { kind: "attachment_skipped", eventId: "event-4" },
      { kind: "progress", step: "validate", count: 1000 },
      { kind: "done", summary: { processedCount: 1000 } },
      { kind: "refined", draftRevision: 3, text: "revised" },
      { kind: "error", code: "window_too_large" },
    ])
      accepts(WorkerFrame, frame);
    rejects(WorkerFrame, { kind: "error", code: "anything" });
    rejects(WorkerFrame, { kind: "progress", step: "Validate!", count: 1 });
    rejects(WorkerFrame, { kind: "context_call", callId: "c", query: {} });
    expect(parseResponse(WorkerFrame, { kind: "later_frame" })).toEqual({
      kind: "unsupported",
    });
    expect(
      parseResponse(WorkerFrame, { kind: "ack", throughSeq: 1, added: true }),
    ).toEqual({
      kind: "ack",
      throughSeq: 1,
      added: true,
    } as unknown as WorkerFrame);
  });
});

describe("worker and ticket HTTP contracts", () => {
  test("requests are closed and carry only lease generations, counts and codes", () => {
    accepts(HeartbeatJob, { leaseGeneration: 1 });
    rejects(HeartbeatJob, { leaseGeneration: 0 });
    accepts(CheckpointJob, {
      leaseGeneration: 1,
      progress: { processedCount: 3, lastRef: "w-1" },
    });
    accepts(CheckpointJob, {
      leaseGeneration: 1,
      progress: {
        windowsTotal: 2,
        windowsCommitted: 1,
        messagesProcessed: 9,
        lastWindowRef: "w-1",
      },
    });
    rejects(CheckpointJob, {
      leaseGeneration: 1,
      progress: { lastRef: "free text with spaces" },
    });
    accepts(CompleteJob, {
      leaseGeneration: 1,
      resultSummary: { processedCount: 3 },
    });
    // A history job's extraction counts: numbers by known reason only.
    accepts(CompleteJob, {
      leaseGeneration: 1,
      resultSummary: {
        processedCount: 3,
        mediaSkipped: 1,
        textTruncated: 0,
        rejected: { citation_not_admitted: 2 },
      },
    });
    rejects(CompleteJob, {
      leaseGeneration: 1,
      resultSummary: { rejected: { "the model said": 1 } },
    });
    rejects(CompleteJob, {
      leaseGeneration: 1,
      resultSummary: { text: "hello" },
    });
    // A failure carries the attempt's usage: one running total per task, ids and counts only.
    const usage = {
      task: "extract_window",
      model: "gpt-6-luna",
      usageKnown: false,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cachedTokens: 0,
      costMicros: 0,
      reservedCostMicros: 9841,
    };
    accepts(FailJob, {
      leaseGeneration: 1,
      retryable: true,
      errorCode: "invalid_output",
      usage: [usage, { ...usage, task: "embed", usageKnown: true }],
    });
    accepts(FailJob, {
      leaseGeneration: 1,
      retryable: false,
      errorCode: "device_absent",
      usage: [],
    });
    rejects(FailJob, {
      leaseGeneration: 1,
      retryable: false,
      errorCode: "device_absent",
    });
    rejects(FailJob, {
      leaseGeneration: 1,
      retryable: true,
      errorCode: "invalid_output",
      usage: [usage, usage],
    });
    rejects(FailJob, {
      leaseGeneration: 1,
      retryable: true,
      errorCode: "invalid_output",
      usage: [{ ...usage, model: "free text with spaces" }],
    });
    rejects(FailJob, {
      leaseGeneration: 1,
      retryable: false,
      errorCode: "anything",
      usage: [],
    });
    accepts(RedeemStreamTicket, { ticket: "a".repeat(43) });
    rejects(RedeemStreamTicket, { ticket: "a".repeat(44) });
    rejects(StreamTicket, "a".repeat(42));
    rejects(IssueStreamTicketResult, { kind: "queued", position: 0 });
    // A history pause names why and when the period ends; nothing else.
    rejects(IssueStreamTicketResult, {
      kind: "history_paused",
      reason: "sometimes",
      resetsAt: "2026-11-01T00:00:00.000Z",
    });
    rejects(IssueStreamTicketResult, {
      kind: "history_paused",
      reason: "auto",
    });
    rejects(JobStreamRefusal, { kind: "queued", position: 1.5 });
  });

  test("results parse with parseResponse and tolerate later kinds", () => {
    const claimed = {
      kind: "claimed",
      job: { id: "job-1", kind: "window", tenantId: "tenant-1", attempt: 1 },
      leaseGeneration: 1,
      leaseMs: 120_000,
      deviceConnectTimeoutMs: 60_000,
      window: windowDescriptor(syntheticEvents(2)),
    };
    for (const [schema, value] of [
      [ClaimJobResult, claimed],
      [ClaimJobResult, { kind: "not_claimable" }],
      [HeartbeatJobResult, { kind: "yield" }],
      [LeaseResult, { kind: "lost" }],
      [RedeemStreamTicketResult, { kind: "redeemed", deviceId: "device-1" }],
      [
        IssueStreamTicketResult,
        { kind: "issued", ticket: "a".repeat(43), expiresAt: 5 },
      ],
      [IssueStreamTicketResult, { kind: "queued", position: 1 }],
      [
        IssueStreamTicketResult,
        {
          kind: "history_paused",
          reason: "manual",
          resetsAt: "2026-11-01T00:00:00.000Z",
        },
      ],
      [
        IssueStreamTicketResult,
        { kind: "llm_budget_reached", resetsAt: "2026-11-01T00:10:00.000Z" },
      ],
      [IssueStreamTicketResult, { kind: "upload_lock_required" }],
      [JobStreamRefusal, { kind: "worker_starting" }],
      [JobStreamRefusal, { kind: "queued", position: 3 }],
    ] as const) {
      const parsed = parseResponse(schema, value);
      expect(parsed instanceof type.errors).toBe(false);
      expect(parseResponse(schema, { kind: "future_kind" })).toEqual({
        kind: "unsupported",
      });
    }
    rejects(ClaimJobResult, {
      ...claimed,
      window: { ...claimed.window, fromSeq: 9 },
    });
  });
});
