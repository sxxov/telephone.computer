import {
  extractionKey,
  planExtraction,
  type ExtractionWindow,
  type WindowMessage,
} from "@server/common/memory/extract";
import { memoryResults } from "@server/common/memory/extract-results";
import { senderRef } from "@server/common/memory/participants";
import { validateMemories } from "@server/common/memory/validate";
import { digest } from "@server/common/platform/digest";
import { expect, test } from "bun:test";

const CHAT = "a".repeat(64);
const LIMITS = {
  maxMemories: 32,
  segmentBytes: 256 * 1024,
  messageTextBytes: 64 * 1024,
  contextBytes: 192 * 1024,
};

function message(index: number, fields: Partial<WindowMessage> = {}) {
  return {
    sourceMessageId: `message-${index}`,
    revision: "original",
    sentAt: new Date(Date.UTC(2026, 8, 30, 1, index)).toISOString(),
    senderId: index % 2 === 0 ? "sender-self" : "sender-peer",
    text: `Text ${index}`,
    mediaParts: 0,
    ...fields,
  };
}
function windowOf(messages: readonly WindowMessage[]): ExtractionWindow {
  return {
    chatKey: CHAT,
    messages,
    names: new Map([
      ["sender-self", "Me"],
      ["sender-peer", "Aisha"],
      ["sender-ben", "Ben"],
    ]),
    self: new Set(["sender-self"]),
  };
}
// Aisha stated memory-a; Ben, a participant who sends nothing in these windows, stated memory-b about himself.
const prior = [
  {
    id: "memory-a",
    text: "The workshop is on 2026-10-05.",
    speakerRef: senderRef(CHAT, "sender-peer"),
    subjectRef: null,
    sourceStartAt: "2026-09-20T00:00:00.000Z",
    sourceEndAt: "2026-09-20T01:00:00.000Z",
    calendar: [
      {
        id: "entry-a",
        kind: "date" as const,
        fromDate: "2026-10-05",
        toDate: "2026-10-06",
      },
    ],
  },
  {
    id: "memory-b",
    text: "Ben prefers tea.",
    speakerRef: senderRef(CHAT, "sender-ben"),
    subjectRef: senderRef(CHAT, "sender-ben"),
    sourceStartAt: "2026-09-20T00:00:00.000Z",
    sourceEndAt: "2026-09-20T01:00:00.000Z",
    calendar: [],
  },
];

test("one call names messages, senders, prior memories and their entries by refs; media-only messages are counted, not shown", () => {
  // A memory stated by someone who is not a participant of this window.
  const stranger = {
    ...prior[1]!,
    id: "memory-c",
    text: "The hall closes at 22:00.",
    speakerRef: senderRef(CHAT, "sender-gone"),
    subjectRef: null,
  };
  const plan = planExtraction(
    windowOf([
      message(0),
      message(1, { text: "", mediaParts: 2 }),
      message(2, { replyToMessageId: "message-0", mediaParts: 1 }),
      message(3, { senderId: "sender-new" }),
    ]),
    [...prior, stranger],
    LIMITS,
  );
  expect(plan.calls).toHaveLength(1);
  const time = prior[0]!.sourceStartAt;
  expect(plan.calls[0]!.input).toEqual({
    maxMemories: 32,
    // The senders, then the participants the prior memories name.
    participants: [
      { id: "p1", name: "Me", self: true },
      { id: "p2", name: "", self: false },
      { id: "p3", name: "Aisha", self: false },
      { id: "p4", name: "Ben", self: false },
    ],
    messages: [
      { id: "s1", sentAt: message(0).sentAt, sender: "p1", text: "Text 0" },
      {
        id: "s2",
        sentAt: message(2).sentAt,
        sender: "p1",
        text: "Text 2",
        replyTo: "s1",
      },
      { id: "s3", sentAt: message(3).sentAt, sender: "p2", text: "Text 3" },
    ],
    memories: [
      {
        id: "m1",
        memory: `<memory speaker="p3" time="${time}">The workshop is on 2026-10-05.</memory>`,
        calendar: [{ ...prior[0]!.calendar[0]!, id: "c1" }],
      },
      {
        id: "m2",
        memory: `<memory speaker="p4" subject="p4" time="${time}">Ben prefers tea.</memory>`,
        calendar: [],
      },
      {
        id: "m3",
        memory: `<memory speaker="unknown" time="${time}">The hall closes at 22:00.</memory>`,
        calendar: [],
      },
    ],
  });
  expect([plan.mediaSkipped, plan.textTruncated]).toEqual([3, 0]);
  expect(plan.refs.messages.get("s2")?.sourceMessageId).toBe("message-2");
  // Participant refs resolve to the stored sender refs that source messages carry.
  expect([...plan.refs.participants]).toEqual(
    ["sender-self", "sender-new", "sender-peer", "sender-ben"].map(
      (sender, index) => [`p${index + 1}`, senderRef(CHAT, sender)],
    ),
  );
  expect([...plan.refs.memories]).toEqual([
    ["m1", "memory-a"],
    ["m2", "memory-b"],
    ["m3", "memory-c"],
  ]);
  expect([...plan.refs.calendar]).toEqual([["c1", "entry-a"]]);
  // The window's range spans its shown messages.
  expect(plan.calls[0]!.scope.range).toEqual({
    startAt: message(0).sentAt,
    endAt: new Date(Date.parse(message(3).sentAt) + 1).toISOString(),
  });
});

test("a window without text plans no call", () => {
  const plan = planExtraction(
    windowOf([
      message(0, { text: " ", mediaParts: 1 }),
      message(1, { text: "" }),
    ]),
    prior,
    LIMITS,
  );
  expect(plan.calls).toEqual([]);
  expect(plan.mediaSkipped).toBe(1);
});

test("a long window is split into calls within the segment bound, sharing the memory allowance; each call admits only its own messages", () => {
  const text = "x".repeat(1000);
  const messages = Array.from({ length: 40 }, (_, index) =>
    message(index, { text }),
  );
  const plan = planExtraction(windowOf(messages), prior, {
    ...LIMITS,
    segmentBytes: 10 * 1024,
  });
  // About 1,080 bytes a message: nine fit each 10 KiB segment.
  expect(plan.calls.length).toBe(5);
  const ids = plan.calls.flatMap((call) =>
    call.input.messages.map((item) => item.id),
  );
  expect(ids).toEqual(messages.map((_, index) => `s${index + 1}`));
  for (const call of plan.calls) {
    expect(call.input.maxMemories).toBe(6);
    const senders = call.input.participants.filter((item) =>
      call.input.messages.some((shown) => shown.sender === item.id),
    );
    expect(
      Buffer.byteLength(JSON.stringify([call.input.messages, senders])),
    ).toBeLessThanOrEqual(10 * 1024 + 64);
    // Ben, whom a prior memory names, is listed with every call's senders.
    expect(call.input.participants.map((item) => item.name)).toContain("Ben");
    expect(call.input.memories.map((item) => item.id)).toEqual(["m1", "m2"]);
  }
  // A memory of the second call citing a message only the first call showed is not admitted.
  const second = plan.calls[1]!;
  const outside = {
    content: "x",
    sourceRefIds: ["s1"],
    speakerRef: "p1",
    subjectRef: null,
    supersedesIds: [],
    calendar: [],
  };
  expect(validateMemories([outside], second.scope, new Set()).rejected).toEqual(
    {
      citation_not_admitted: 1,
    },
  );
});

test("however escape-heavy the text, each call's input stays inside its bounds as the request carries it", () => {
  const quoted = '"\\\n'.repeat(500);
  const heavy = Array.from({ length: 20 }, (_, index) => ({
    ...prior[1]!,
    id: `memory-${index}`,
    text: '"'.repeat(8 * 1024),
  }));
  const plan = planExtraction(
    windowOf(
      Array.from({ length: 300 }, (_, index) =>
        message(index, { text: quoted }),
      ),
    ),
    heavy,
    LIMITS,
  );
  expect(plan.calls.length).toBeGreaterThan(1);
  for (const call of plan.calls) {
    const carried = (value: unknown) =>
      Buffer.byteLength(JSON.stringify(JSON.stringify(value)));
    expect(
      carried([call.input.messages, call.input.participants]),
    ).toBeLessThanOrEqual(LIMITS.segmentBytes + 1024);
    expect(carried(call.input.memories)).toBeLessThanOrEqual(
      LIMITS.contextBytes + 1024,
    );
  }
});

test("an overlong message is cut at a code point and marked; prior memories past the context bound are left out", () => {
  const plan = planExtraction(
    windowOf([message(0, { text: `${"é".repeat(40)}${"😀".repeat(40)}` })]),
    prior,
    { ...LIMITS, messageTextBytes: 100, contextBytes: 300 },
  );
  const [shown] = plan.calls[0]!.input.messages;
  expect(shown?.truncated).toBe(true);
  expect(shown!.text).toBe(`${"é".repeat(40)}${"😀".repeat(5)}`);
  expect(plan.textTruncated).toBe(1);
  expect(plan.calls[0]!.input.memories.map((item) => item.id)).toEqual(["m1"]);
  expect([...plan.refs.memories.values()]).toEqual(["memory-a"]);
});

test("accepted memories become commit rows with refs resolved to stored identities", () => {
  const plan = planExtraction(
    windowOf([message(0), message(1)]),
    prior,
    LIMITS,
  );
  const call = plan.calls[0]!;
  const checked = validateMemories(
    [
      {
        content:
          "The workshop moved to 2026-10-07; the call is at 10:00 UTC+08:00.",
        sourceRefIds: ["s2", "s1"],
        speakerRef: "p2",
        subjectRef: null,
        supersedesIds: ["m1"],
        calendar: [
          {
            kind: "date",
            previousEntryId: "c1",
            fromDate: "2026-10-07",
            toDate: "2026-10-08",
          },
          {
            kind: "instant",
            previousEntryId: null,
            fromAt: "2026-10-08T02:00:00.000Z",
            toAt: "2026-10-08T02:00:00.000Z",
            timeZone: "+08:00",
            timeZoneSourceRefId: "s2",
          },
        ],
      },
      {
        content: "Aisha said Ben likes tea.",
        sourceRefIds: ["s2"],
        speakerRef: "p2",
        subjectRef: "p3",
        supersedesIds: [],
        calendar: [],
      },
    ],
    call.scope,
    new Set(),
  );
  const source = (index: number) => ({
    sourceMessageId: `message-${index}`,
    revision: "original",
  });
  // Speaker and subject are stored as the digests source messages carry (P2-04's sender_ref).
  const aisha = digest("sender_ref.v1", [CHAT, "sender-peer"]);
  expect(senderRef(CHAT, "sender-peer")).toBe(aisha);
  expect(memoryResults(checked.accepted, plan.refs)).toEqual({
    memories: [
      {
        content:
          "The workshop moved to 2026-10-07; the call is at 10:00 UTC+08:00.",
        sourceStartAt: message(0).sentAt,
        sourceEndAt: new Date(Date.parse(message(1).sentAt) + 1).toISOString(),
        speakerRef: aisha,
      },
      {
        content: "Aisha said Ben likes tea.",
        sourceStartAt: message(1).sentAt,
        sourceEndAt: new Date(Date.parse(message(1).sentAt) + 1).toISOString(),
        speakerRef: aisha,
        subjectRef: senderRef(CHAT, "sender-ben"),
      },
    ],
    citations: [
      { memory: 0, ...source(1) },
      { memory: 0, ...source(0) },
      { memory: 1, ...source(1) },
    ],
    supersessions: [{ memory: 0, supersedesMemoryId: "memory-a" }],
    calendar: [
      {
        memory: 0,
        kind: "date",
        previousEntryId: "entry-a",
        fromDate: "2026-10-07",
        toDate: "2026-10-08",
      },
      {
        memory: 0,
        kind: "instant",
        previousEntryId: null,
        fromAt: "2026-10-08T02:00:00.000Z",
        toAt: "2026-10-08T02:00:00.000Z",
        timeZone: "+08:00",
        timeZoneSource: source(1),
      },
    ],
  });
});

test("the extraction key digests the chat, the window, the model and the prompt", () => {
  const inputs = {
    chatKey: CHAT,
    windowDigest: "d".repeat(64),
    model: "gpt-6-luna",
    promptRev: "0123456789ab",
  };
  expect(extractionKey(inputs)).toBe(digest("extraction.v1", inputs));
  expect(extractionKey({ ...inputs, promptRev: "ba9876543210" })).not.toBe(
    extractionKey(inputs),
  );
});

test("a remember request's message carries the hint in the call that shows it, and only there", () => {
  const messages = [
    message(0),
    message(1, { text: "", mediaParts: 1 }),
    message(2),
    message(3),
  ];
  const plan = planExtraction(windowOf(messages), prior, LIMITS, "message-2");
  expect(plan.calls).toHaveLength(1);
  // The hint names the message by its ref in this call: s1 and s2 are the two with text before it.
  expect(plan.calls[0]!.input.remember).toBe("s2");
  expect(plan.refs.messages.get("s2")?.sourceMessageId).toBe("message-2");
  // No request, no hint; a message without text is never shown, so its request has none.
  expect(
    planExtraction(windowOf(messages), prior, LIMITS).calls[0]!.input,
  ).not.toHaveProperty("remember");
  expect(
    planExtraction(windowOf(messages), prior, LIMITS, "message-1").calls[0]!
      .input,
  ).not.toHaveProperty("remember");
  // Segments: only the one that holds the message has the hint.
  const long = Array.from({ length: 6 }, (_, index) =>
    message(index, { text: "x".repeat(60_000) }),
  );
  const split = planExtraction(windowOf(long), [], LIMITS, "message-5");
  expect(split.calls.length).toBeGreaterThan(1);
  expect(split.calls.map((call) => call.input.remember !== undefined)).toEqual(
    split.calls.map((_, index) => index === split.calls.length - 1),
  );
});

test("a request's extraction key differs from the window's own, and from another request's", () => {
  const inputs = {
    chatKey: CHAT,
    windowDigest: "d".repeat(64),
    model: "model",
    promptRev: "rev",
  };
  const plain = extractionKey(inputs);
  const asked = extractionKey({ ...inputs, rememberRequestId: "request-1" });
  expect(asked).not.toBe(plain);
  expect(extractionKey({ ...inputs, rememberRequestId: "request-2" })).not.toBe(
    asked,
  );
  // Without a request the key is the one every earlier window was stored under.
  expect(plain).toBe(
    digest("extraction.v1", {
      chatKey: CHAT,
      windowDigest: inputs.windowDigest,
      model: inputs.model,
      promptRev: inputs.promptRev,
    }),
  );
});
