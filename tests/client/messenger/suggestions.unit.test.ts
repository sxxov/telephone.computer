import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import type { JobStreamState } from "@common/contracts/native/jobs";
import { indexReplies } from "../../../packages/client/messenger/src/features/conversation/replies";
import {
  readSuggestion,
  type SuggestionRead,
} from "../../../packages/client/messenger/src/features/suggestions/requests";
import {
  slotView,
  type SlotView,
} from "../../../packages/client/messenger/src/features/suggestions/slot";
import { scriptedClient } from "./api.support";
import { message } from "./read-model.support";

// Each state of a target's suggestion slot (P3-06, C104): what the API's read
// says, what the slot shows while the sync service streams a pending job, and
// that every state keeps the slot's size.

const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
const optionsFile = source(
  "features/suggestions/components/SuggestionOptions.tsx",
);
const FONT_SCALE = 1.25;
await mock.module(
  realpathSync(Bun.resolveSync("react-native", optionsFile)),
  () => ({
    View: "View",
    Text: "Text",
    Pressable: "Pressable",
    TextInput: "TextInput",
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    useWindowDimensions: () => ({ fontScale: FONT_SCALE }),
  }),
);
type Component = (props: r<Record<string, unknown>>) => unknown;
const { SuggestionOptions } = (await import(optionsFile)) as {
  SuggestionOptions: Component;
};
const { MessageActions } = (await import(
  source("features/conversation/components/MessageActions.tsx")
)) as { MessageActions: Component };

type Node = { type: unknown; props: Record<string, unknown> };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "props" in value;
}

function render(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(render);
  if (!isNode(value)) return value;
  if (typeof value.type === "function")
    return render((value.type as (props: unknown) => unknown)(value.props));
  return {
    type: value.type,
    props: { ...value.props, children: render(value.props.children) },
  };
}

function walk(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(walk);
  if (!isNode(value)) return [];
  return [value, ...walk(value.props.children)];
}

function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(text).join("");
  return isNode(value) ? text(value.props.children) : "";
}

const GROUP = "group-a";
const CHAT_KEY = "c".repeat(64);
const target = {
  targetKey: "a".repeat(64),
  messageId: "message-7",
  sentAt: "2026-10-14T01:02:03.000Z",
  sequence: "42",
};

async function read(status: number, body: unknown) {
  const { client, sent } = scriptedClient(() =>
    Response.json(body, { status }),
  );
  const result = await readSuggestion(client, GROUP, CHAT_KEY, target);
  return { result, sent };
}

test("a suggestion read keeps each state the API answers, and a newer kind as unsupported", async () => {
  const ready = await read(200, {
    kind: "ready",
    options: [{ text: "See you at 8!" }, { text: "Running late" }],
    generatedAt: "2026-10-14T01:05:00.000Z",
    coverage: { owners: 2, ownersSearched: 2, timedOut: 0, truncated: false },
  });
  expect(ready.result).toEqual({
    kind: "ready",
    options: ["See you at 8!", "Running late"],
  });
  // The read names the caller's chat, the message's time and its local sequence.
  const url = new URL(ready.sent[0]!.url);
  expect(url.pathname).toBe(
    `/v2/groups/${GROUP}/suggestions/${target.targetKey}`,
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    chatKey: CHAT_KEY,
    sentAt: target.sentAt,
    sequence: "42",
  });
  expect((await read(202, { kind: "pending", jobId: "job-9" })).result).toEqual(
    { kind: "pending", jobId: "job-9" },
  );
  for (const [status, kind] of [
    [200, "not_replyable"],
    [200, "not_processed"],
    [403, "not_authorized"],
    [409, "unknown_chat"],
    [409, "device_registration_required"],
  ] as const)
    expect((await read(status, { kind })).result).toEqual({ kind });
  expect((await read(200, { kind: "regenerating", eta: 3 })).result).toEqual({
    kind: "unsupported",
  });
});

const streaming: JobStreamState = {
  state: "streaming",
  code: null,
  refined: null,
};

function view(
  read: r<SuggestionRead> | undefined,
  job?: r<JobStreamState>,
  rereading = false,
): SlotView {
  return slotView({ read, readFailed: false, job, rereading });
}

test("each suggestion state has its own slot view, and a failed job waits for the person", () => {
  expect(view(undefined)).toEqual({ kind: "loading" });
  expect(view({ kind: "ready", options: ["Yes"] })).toEqual({
    kind: "options",
    options: ["Yes"],
  });
  const pending: SuggestionRead = { kind: "pending", jobId: "job-1" };
  expect(view(pending)).toEqual({ kind: "generating" });
  expect(view(pending, streaming)).toEqual({ kind: "generating" });
  // The job ended: the options are read again, and a read that is still pending afterwards can be retried.
  const done = { ...streaming, state: "done" as const };
  expect(view(pending, done, true)).toEqual({ kind: "generating" });
  expect(view(pending, done, false)).toMatchObject({
    kind: "unavailable",
    retry: true,
  });
  expect(
    view(pending, { ...streaming, state: "failed", code: "invalid_window" }),
  ).toEqual({
    kind: "unavailable",
    text: "Suggestions could not be prepared. Try again",
    retry: true,
  });
  expect(
    view(pending, {
      ...streaming,
      state: "failed",
      code: "not_requesting_device",
    }),
  ).toMatchObject({ kind: "unavailable", retry: true });
  expect(view({ kind: "not_processed" })).toEqual({
    kind: "note",
    text: "This message has not been read yet.",
  });
  expect(view({ kind: "not_replyable" })).toEqual({
    kind: "note",
    text: "No reply needed.",
  });
  expect(view({ kind: "not_authorized" })).toMatchObject({
    kind: "unavailable",
    retry: false,
  });
  expect(view({ kind: "unknown_chat" })).toMatchObject({
    kind: "unavailable",
    retry: true,
  });
  expect(view({ kind: "unsupported" })).toEqual({ kind: "neutral" });
  expect(
    slotView({
      read: undefined,
      readFailed: true,
      job: undefined,
      rereading: false,
    }),
  ).toMatchObject({ kind: "unavailable", retry: true });
});

function slot(slotState: r<SlotView>, refine = true) {
  const calls: string[] = [];
  const tree = render(
    SuggestionOptions({
      view: slotState,
      onPick: (picked: string) => calls.push(`pick:${picked}`),
      onRetry: () => calls.push("retry"),
      onRefine: refine ? () => calls.push("refine") : null,
    }),
  );
  const root = walk(tree)[0]!;
  const press = (label: string) => {
    const button = walk(tree).find(
      (node: r<Node>) => node.type === "Pressable" && text(node) === label,
    );
    if (button === undefined) throw new Error(`No button ${label}`);
    (button.props.onPress as () => void)();
  };
  return { tree, root, calls, press };
}

test("options are single-line previews, a tap fills the composer with the full text, and fewer options keep the slot's size", () => {
  const long = `Yes, I'll be there at 8 and I'll bring the cake. ${"More words. ".repeat(40)}`;
  const two = slot({ kind: "options", options: [long, "Running late"] });
  const lines = walk(two.tree).filter(
    (node: r<Node>) => node.type === "Text" && node.props.numberOfLines === 1,
  );
  expect(lines).toHaveLength(SUGGESTION_OPTIONS);
  expect(lines.map(text)).toEqual([long, "Running late", ""]);
  two.press(long);
  expect(two.calls).toEqual([`pick:${long}`]);
  // Every state reserves the same rows: the options and one row of actions.
  const height = (SUGGESTION_OPTIONS + 1) * 40 * FONT_SCALE;
  for (const state of [
    { kind: "options", options: ["Only one"] },
    { kind: "loading" },
    { kind: "generating" },
    { kind: "note", text: "No reply needed." },
    { kind: "unavailable", text: "Try again", retry: true },
    { kind: "neutral" },
  ] as const) {
    const { root } = slot(state);
    expect(root.props.accessibilityLabel).toBe("Reply suggestions");
    const [, sized] = root.props.style as [unknown, { minHeight: number }];
    expect(sized.minHeight).toBe(height);
  }
});

test("a pending or failed slot says so, retries on request, and a newer kind shows nothing", () => {
  expect(text(slot({ kind: "generating" }).tree)).toContain(
    "Preparing suggestions…",
  );
  const failed = slot({
    kind: "unavailable",
    text: "Suggestions could not be prepared. Try again",
    retry: true,
  });
  failed.press("Try again");
  failed.press("Refine draft");
  expect(failed.calls).toEqual(["retry", "refine"]);
  const neutral = slot({ kind: "neutral" }, false);
  expect(text(neutral.tree)).toBe("");
  expect(
    walk(neutral.tree).some((node: r<Node>) => node.type === "Pressable"),
  ).toBe(false);
});

test("actual replies render before the suggestion slot, which only replyable targets get", () => {
  const events = [
    message(1),
    message(2, { replyTo: { messageId: "message-1", partId: null } }),
  ];
  const composer = { sends: false, selectReply: () => undefined };
  const options = SuggestionOptions({
    view: { kind: "options", options: ["Sure"] },
    onPick: () => undefined,
    onRetry: () => undefined,
    onRefine: null,
  });
  const tree = render(
    MessageActions({
      event: events[0],
      composer,
      replies: indexReplies(events),
      suggestions: options,
    }),
  );
  const labels = walk(tree)
    .map((node: r<Node>) => node.props.accessibilityLabel)
    .filter((label: unknown) => typeof label === "string");
  expect(labels).toEqual(["Replies", "Reply suggestions"]);
  const plain = render(
    MessageActions({
      event: events[1],
      composer,
      replies: indexReplies(events),
      suggestions: null,
    }),
  );
  expect(
    walk(plain).some(
      (node: r<Node>) => node.props.accessibilityLabel === "Reply suggestions",
    ),
  ).toBe(false);
});
