import { expect, test } from "bun:test";
import { eventInHand } from "../../../packages/client/messenger/src/features/conversation/in-hand";
import { readModelKeys } from "../../../packages/client/messenger/src/native/read-model";
import { queryHarness } from "./query.support";
import { connection, cursorOf, message } from "./read-model.support";

// The words of a message the timeline already shows are on the phone and in the cache one tap earlier: Select text draws them
// at once and its read confirms them (C146).

const whatsapp = connection("whatsapp");

test("a message of the chat's loaded pages is in hand by its id, from any page; one the pages do not hold is not", () => {
  const harness = queryHarness();
  const cache = harness.client();
  const target = { connection: whatsapp, chatKey: "chat-1" };
  expect(eventInHand(cache, target, "message-2")).toBeNull();
  cache.setQueryData(readModelKeys.timeline(whatsapp, "chat-1"), () => ({
    pages: [
      {
        chatKey: "chat-1",
        events: [message(5), message(4)],
        nextBefore: cursorOf(message(4)),
      },
      {
        chatKey: "chat-1",
        events: [message(3), message(2)],
        nextBefore: null,
      },
    ],
    pageParams: [null, "4"],
  }));
  expect(eventInHand(cache, target, "message-2")?.text).toBe("text 2");
  expect(eventInHand(cache, target, "message-5")?.messageId).toBe("message-5");
  expect(eventInHand(cache, target, "message-9")).toBeNull();
  expect(
    eventInHand(cache, { ...target, chatKey: "chat-2" }, "message-2"),
  ).toBeNull();
  harness.reset();
});
