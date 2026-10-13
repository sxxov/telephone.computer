import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { extractionWindow } from "@server/ingest-worker/pipeline/extract-input";
import { expect, test } from "bun:test";
import {
  SYNTHETIC_CHAT,
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

function admitted(events: readonly r<SourceMessageEvent>[]) {
  return {
    begin: windowBegin(windowDescriptor(events)),
    events,
    bytes: 0,
  };
}

const [one, two, three] = syntheticEvents(3);

test("a window's edits give their message the edit's revision and text; other messages stay original", () => {
  const edit: SourceMessageEvent = {
    kind: "edit",
    sequence: 4,
    eventId: "event-4",
    observedAt: null,
    source: {
      chat: SYNTHETIC_CHAT,
      messageId: "message-2",
      partId: "0",
      revisionId: "rev-1",
    },
    text: "edited text",
  };
  const later = {
    ...edit,
    sequence: 5,
    eventId: "event-5",
    source: { ...edit.source, revisionId: "rev-2" },
    text: "edited again",
  };
  const window = extractionWindow(admitted([one!, two!, three!, edit, later]));
  expect(
    window.messages.map(({ sourceMessageId, revision, text }) => ({
      sourceMessageId,
      revision,
      text,
    })),
  ).toEqual([
    {
      sourceMessageId: "message-1",
      revision: "original",
      text: "synthetic text 1",
    },
    { sourceMessageId: "message-2", revision: "rev-2", text: "edited again" },
    {
      sourceMessageId: "message-3",
      revision: "original",
      text: "synthetic text 3",
    },
  ]);
});

test("a message deleted in the window is left out, and changes to messages outside it change nothing", () => {
  const removals: SourceMessageEvent[] = [
    {
      kind: "delete_message",
      sequence: 4,
      eventId: "event-4",
      observedAt: null,
      source: { chat: SYNTHETIC_CHAT, messageId: "message-1" },
    },
    {
      kind: "delete_part",
      sequence: 5,
      eventId: "event-5",
      observedAt: null,
      source: { chat: SYNTHETIC_CHAT, messageId: "message-3", partId: "0" },
    },
    {
      kind: "edit",
      sequence: 6,
      eventId: "event-6",
      observedAt: null,
      source: {
        chat: SYNTHETIC_CHAT,
        messageId: "message-9",
        partId: "0",
        revisionId: "rev-1",
      },
      text: "not in this window",
    },
  ];
  const window = extractionWindow(admitted([one!, two!, three!, ...removals]));
  expect(window.messages.map((message) => message.sourceMessageId)).toEqual([
    "message-2",
  ]);
  expect(window.messages[0]!.revision).toBe("original");
});
