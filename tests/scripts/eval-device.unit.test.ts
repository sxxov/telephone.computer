import { SUGGEST_CONTEXT_CALLS } from "@server/ingest-worker/limits";
import { describe, expect, test } from "bun:test";
import type { SuggestionCase } from "../../evals/graders/cases";
import { caseTools } from "../../scripts/eval-context";

// The eval's simulated device answers a context case's tool calls through the
// worker's own tool loop, deterministically and within the context contract.

const at = (day: number, hour: number) =>
  `2026-10-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;

const item: SuggestionCase = {
  id: "en-ctx-test",
  tags: ["context"],
  input: {
    replyLanguage: "en",
    target: "What time again?",
    targetId: "target",
    recentMessages: [
      `<message sender="Ben" time="${at(11, 10)}">see you &amp; the kids</message>`,
      `<message sender="the user" time="${at(11, 12)}">ok</message>`,
    ],
    observedReplies: [],
    memories: [],
  },
  device: {
    targetTime: at(12, 2),
    earlier: [
      // 01:00 on 9 October in Kuala Lumpur (UTC+8).
      { time: at(8, 17), text: "Hike meets at 7:30" },
      { time: at(9, 3), text: "hike was fun" },
      { time: at(10, 3), text: "Hike photos later" },
    ],
  },
  expect: { notes: "States 7:30.", uses: ["7:30"] },
};

type Output = {
  error?: string;
  continuation?: string | null;
  result?: {
    status: string;
    rows?: { text: string; source: { messageId: string } }[];
    hits?: { text: string }[];
    items?: { status: string }[];
  };
};

function tools() {
  const wired = caseTools(item)!;
  const signal = new AbortController().signal;
  return {
    ...wired,
    call: async (name: string, args: unknown) =>
      (await wired.tools.onToolCall(
        { name, arguments: args },
        signal,
      )) as Output,
  };
}

const source = (messageId: string) => ({
  messageId,
  partId: null,
  revisionId: null,
});
const texts = (output: r<Output>) =>
  (output.result?.rows ?? output.result?.hits ?? []).map((row) => row.text);

describe("eval device", () => {
  test("the chat is the earlier messages, then the streamed ones unescaped, then the target", async () => {
    const { call } = tools();
    const before = await call("context_neighbors", {
      anchor: source("target"),
      direction: "before",
      limit: 16,
      continuation: null,
    });
    expect(
      before.result?.rows?.map((row) => [row.source.messageId, row.text]),
    ).toEqual([
      ["msg5", "ok"],
      ["msg4", "see you & the kids"],
      ["msg3", "Hike photos later"],
      ["msg2", "hike was fun"],
      ["msg1", "Hike meets at 7:30"],
    ]);
    const target = await call("context_ids", { sources: [source("target")] });
    expect(target.result?.items).toMatchObject([
      { status: "found", row: { text: "What time again?" } },
    ]);
    const { device: _device, ...windowCase } = item;
    expect(caseTools(windowCase)).toBeUndefined();
  });

  test("neighbours before the target page nearest first with a continuation", async () => {
    const { call, tools: loop } = tools();
    expect(loop.maxCalls).toBe(SUGGEST_CONTEXT_CALLS);
    const first = await call("context_neighbors", {
      anchor: source("target"),
      direction: "before",
      limit: 3,
      continuation: null,
    });
    expect(texts(first)).toEqual([
      "ok",
      "see you & the kids",
      "Hike photos later",
    ]);
    const next = await call("context_neighbors", {
      anchor: source("target"),
      direction: "before",
      limit: 3,
      continuation: first.continuation,
    });
    expect(texts(next)).toEqual(["hike was fun", "Hike meets at 7:30"]);
    expect(next.continuation).toBeNull();
  });

  test("offsets skip, ids say found or missing, and an unknown anchor is missing", async () => {
    const { call, calls } = tools();
    expect(
      texts(
        await call("context_offset", {
          anchor: source("target"),
          offset: -4,
          limit: 2,
          continuation: null,
        }),
      ),
    ).toEqual(["hike was fun", "Hike meets at 7:30"]);
    expect(
      (
        await call("context_offset", {
          anchor: source("msg2"),
          offset: -3,
          limit: 1,
          continuation: null,
        })
      ).result?.status,
    ).toBe("offset_unavailable");
    const ids = await call("context_ids", {
      sources: [source("msg1"), source("msg9")],
    });
    expect(ids.result?.items?.map((entry) => entry.status)).toEqual([
      "found",
      "missing",
    ]);
    expect(
      (
        await call("context_neighbors", {
          anchor: source("msg9"),
          direction: "after",
          limit: 1,
          continuation: null,
        })
      ).result?.status,
    ).toBe("anchor_missing");
    expect(calls.map((entry) => entry.outcome)).toEqual([
      "ok",
      "offset_unavailable",
      "ok",
      "anchor_missing",
    ]);
  });

  test("search is literal and case-sensitive, pages by its cursor and keeps to a range", async () => {
    const { call } = tools();
    const first = await call("context_search", {
      term: "Hike",
      fromInclusive: null,
      toExclusive: null,
      limit: 1,
      continuation: null,
    });
    expect(texts(first)).toEqual(["Hike meets at 7:30"]);
    const next = await call("context_search", {
      term: "Hike",
      fromInclusive: null,
      toExclusive: null,
      limit: 1,
      continuation: first.continuation,
    });
    expect(texts(next)).toEqual(["Hike photos later"]);
    const ranged = await call("context_search", {
      term: "ike",
      fromInclusive: "2026-10-09T00:00:00Z",
      toExclusive: "2026-10-11T00:00:00Z",
      limit: 5,
      continuation: null,
    });
    expect(texts(ranged)).toEqual(["hike was fun", "Hike photos later"]);
  });

  test("a calendar date is read in its time zone and a range in UTC", async () => {
    const { call } = tools();
    const local = await call("context_date", {
      date: "2026-10-09",
      timeZone: "Asia/Kuala_Lumpur",
      limit: 5,
      continuation: null,
    });
    expect(texts(local)).toEqual(["Hike meets at 7:30", "hike was fun"]);
    const offset = await call("context_date", {
      date: "2026-10-09",
      timeZone: "-05:00",
      limit: 5,
      continuation: null,
    });
    expect(texts(offset)).toEqual(["Hike photos later"]);
    const range = await call("context_date_range", {
      fromInclusive: "2026-10-10T00:00:00Z",
      toExclusive: "2026-10-12T00:00:00Z",
      limit: 2,
      continuation: null,
    });
    expect(texts(range)).toEqual(["Hike photos later", "see you & the kids"]);
    const rest = await call("context_date_range", {
      fromInclusive: "2026-10-10T00:00:00Z",
      toExclusive: "2026-10-12T00:00:00Z",
      limit: 2,
      continuation: range.continuation,
    });
    expect(texts(rest)).toEqual(["ok"]);
  });
});
