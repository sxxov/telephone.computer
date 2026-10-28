import { expect, test } from "bun:test";
import {
  targetMemo,
  type KeptTargets,
  type ReplyableTarget,
} from "../../../packages/client/messenger/src/features/conversation/replyable";

// A chat opened after a restart has no read of its replyable targets in the process: its last-known copy on the phone stands
// in for them until the read answers (C146, X1).

const target = (id: string): ReplyableTarget => ({
  sourceMessageId: id,
  targetKey: `target-${id}`,
  sentAt: "2026-10-28T09:00:00.000Z",
});

function kept() {
  const store = new Map<string, string>();
  const adapter: KeptTargets = {
    read: (key) => store.get(key) ?? null,
    write: (key, json) => void store.set(key, json),
  };
  return { store, adapter };
}

test("a read's targets are written to the phone, and a new process recalls them by chat", () => {
  const { store, adapter } = kept();
  targetMemo(5, adapter).remember(
    "u|g|c",
    new Map([
      ["m1", target("m1")],
      ["m2", target("m2")],
    ]),
  );
  expect(store.get("u|g|c")).not.toContain("text");
  // A restart: a new memo over the same kept copy.
  const recalled = targetMemo(5, adapter).recall("u|g|c");
  expect([...(recalled?.keys() ?? [])]).toEqual(["m1", "m2"]);
  expect(recalled?.get("m2")).toEqual(target("m2"));
  expect(targetMemo(5, adapter).recall("u|g|other")).toBeUndefined();
});

test("an access change that lists none replaces the kept copy with none", () => {
  const { adapter } = kept();
  const memo = targetMemo(5, adapter);
  memo.remember("u|g|c", new Map([["m1", target("m1")]]));
  memo.remember("u|g|c", new Map());
  expect(targetMemo(5, adapter).recall("u|g|c")?.size).toBe(0);
});

test("a kept copy that does not read is no copy: the chat shows no places until its read answers", () => {
  const { store, adapter } = kept();
  store.set("u|g|c", "not json");
  expect(targetMemo(5, adapter).recall("u|g|c")).toBeUndefined();
  store.set("u|g|c", '[{"sourceMessageId":7}]');
  expect(targetMemo(5, adapter).recall("u|g|c")).toBeUndefined();
});
