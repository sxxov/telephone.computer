import { expect, test } from "bun:test";
import { timelineInHand } from "../../../packages/client/messenger/src/features/conversation/in-hand";
import {
  targetMemo,
  type ReplyableTarget,
} from "../../../packages/client/messenger/src/features/conversation/replyable";
import { readModelKeys } from "../../../packages/client/messenger/src/native/read-model";
import { queryHarness } from "./query.support";
import { connection } from "./read-model.support";

// A chat opened again is drawn on the push (OWN-6, the art director's option C): its first page of messages is in the
// cache, and the groups' places are what the chat's last read said.

const whatsapp = connection("whatsapp");

test("a chat's first page is in hand once it was read, and not while it is only being read or was never asked for", async () => {
  const harness = queryHarness();
  const cache = harness.client();
  const target = { connection: whatsapp, chatKey: "chat-1" };
  expect(timelineInHand(cache, target)).toBe(false);
  // A read that has not answered is not a page in hand.
  // The read never answers, and is cancelled when the harness resets: that is not a failure of the test.
  cache
    .fetchQuery({
      queryKey: readModelKeys.timeline(whatsapp, "chat-1"),
      queryFn: () => new Promise(() => undefined),
    })
    .catch(() => undefined);
  expect(timelineInHand(cache, target)).toBe(false);
  cache.setQueryData(readModelKeys.timeline(whatsapp, "chat-1"), () => ({
    pages: [],
    pageParams: [],
  }));
  expect(timelineInHand(cache, target)).toBe(true);
  // Another chat is not.
  expect(timelineInHand(cache, { ...target, chatKey: "chat-2" })).toBe(false);
  harness.reset();
});

const target = (id: string): ReplyableTarget => ({
  sourceMessageId: id,
  targetKey: `target-${id}`,
  sentAt: "2026-10-28T09:00:00.000Z",
});

test("the last read of a chat's replyable targets is remembered for the newest chats only, and a newer read replaces it", () => {
  const memo = targetMemo(2);
  const one = new Map([["m1", target("m1")]]);
  const two = new Map([["m2", target("m2")]]);
  memo.remember("a", one);
  memo.remember("b", two);
  expect(memo.recall("a")).toBe(one);
  // A third chat pushes out the one read longest ago; reading a chat again makes it the newest.
  memo.remember("a", one);
  memo.remember("c", new Map());
  expect(memo.recall("b")).toBeUndefined();
  expect(memo.recall("a")).toBe(one);
  expect(memo.recall("c")?.size).toBe(0);
  // An access change replaces the list with none, and none is what is recalled.
  memo.remember("a", new Map());
  expect(memo.recall("a")?.size).toBe(0);
});
