import { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { ownerZone } from "../support/synthetic-events";
import {
  chatEvents,
  eventCounts,
  planWindows,
  syntheticChats,
} from "../support/synthetic-history";

// The load-test generator (P2-09) promises deterministic, WhatsApp-shaped histories.

const INPUT = { seed: 11, tenants: 4, chatsPerTenant: 10, messages: 20_000 };

test("the same seed gives the same chats, events and window digests; another seed does not", () => {
  const digests = (seed: number) =>
    syntheticChats({ ...INPUT, seed })
      .slice(0, 6)
      .flatMap((chat) =>
        planWindows(chat, chatEvents(chat)).map((window) => window.digest),
      );
  expect(digests(11)).toEqual(digests(11));
  expect(digests(12)).not.toEqual(digests(11));
});

test("histories hold exactly the asked messages, in direct chats and groups of up to 50, as valid device events", () => {
  const chats = syntheticChats({ ...INPUT, chatsPerTenant: 20 });
  const sizes = chats.map((chat) => chat.participants.length);
  expect(Math.min(...sizes)).toBe(2);
  expect(Math.max(...sizes)).toBeGreaterThanOrEqual(30);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(50);
  let messages = 0;
  for (const chat of chats) {
    const events = chatEvents(chat);
    messages += eventCounts(events).messages;
    expect(events.map((event) => event.sequence)).toEqual(
      events.map((_, index) => index + 1),
    );
    for (const event of events)
      expect(SourceMessageEvent(event) instanceof type.errors).toBe(false);
  }
  expect(messages).toBe(20_000);
});

test("histories mix English, Chinese, Malay and code-switched text with replies, edits, deletes and media", () => {
  const events = syntheticChats(INPUT).flatMap((chat) => chatEvents(chat));
  const counts = eventCounts(events);
  const share = (value: number) => value / counts.messages;
  expect(share(counts.chinese)).toBeGreaterThan(0.1);
  expect(share(counts.replies)).toBeGreaterThan(0.05);
  expect(share(counts.media)).toBeGreaterThan(0.03);
  expect(share(counts.edits)).toBeGreaterThan(0.005);
  expect(share(counts.deletes)).toBeGreaterThan(0.003);
  const texts = events.flatMap((event) =>
    event.kind === "message" ? [event.text] : [],
  );
  expect(texts.some((text) => /\b(boleh|jumpa|pukul)\b/.test(text))).toBe(true);
  expect(texts.some((text) => /\b(lah|liao|walao)\b/.test(text))).toBe(true);
});

test("windows split on the owner's local day, which moves while they travel, and keep edits with their message", () => {
  const chats = syntheticChats(INPUT);
  let abroad = 0;
  for (const chat of chats) {
    const events = chatEvents(chat);
    const windows = planWindows(chat, events);
    expect(windows.map((window) => window.start)).toEqual([
      0,
      ...windows.slice(0, -1).map((window) => window.end),
    ]);
    for (const window of windows) {
      const days = new Set<string>();
      for (const event of events.slice(window.start, window.end)) {
        if (event.kind !== "message") continue;
        const at = Date.parse(event.sourceTimestamp);
        const zone = ownerZone(chat, at);
        if (zone.abroad) abroad += 1;
        days.add(
          new Date(at + zone.offsetMinutes * 60_000).toISOString().slice(0, 10),
        );
      }
      expect(days.size).toBeLessThanOrEqual(1);
      expect(events[window.start]!.kind).toBe("message");
    }
  }
  expect(abroad).toBeGreaterThan(0);
});
