import { expect, test } from "bun:test";
import { lateGroup } from "../../../packages/client/messenger/src/features/conversation/late-group";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { ScrollViewModel } from "./scroll-view.support";

// A group (a message's inline suggestions) that arrives after its row was drawn moves no visible row (C146, T13): its
// cards grow in on one short spring with the list's end held, and a group the page already knew is there in the first frame.

test("a group known when its row was drawn is never late; one that arrives afterwards is, for as long as the row shows that message", () => {
  const first = lateGroup(null, "message-1", true);
  expect(first.late).toBe(false);
  // The same row, the group still there: still not late.
  expect(lateGroup(first.memory, "message-1", true).late).toBe(false);
  // A row drawn without a group, which then arrives: late, and it stays late while the row shows the message.
  const bare = lateGroup(null, "message-2", false);
  expect(bare.late).toBe(false);
  const arrived = lateGroup(bare.memory, "message-2", true);
  expect(arrived.late).toBe(true);
  expect(lateGroup(arrived.memory, "message-2", true).late).toBe(true);
  // The list reuses the row for another message: what it knew of the first is forgotten.
  expect(lateGroup(arrived.memory, "message-3", true).late).toBe(false);
});

test("a group that arrives late at the list's end is glided to, not jumped to: armed by the late row, the growth goes to the glide in no single frame, and the instant follow stands aside", () => {
  const height = 700;
  const content = 2_000;
  const glided: number[] = [];
  const anchor = bottomAnchor();
  anchor.glideWith((by: number) => glided.push(by));
  const model = new ScrollViewModel(anchor, {
    height,
    content,
    y: content - height,
  });
  // The row of the message that got a group arms the anchor (as a send does); the cards then lay out in a few size events.
  anchor.arm();
  for (const grown of [content + 60, content + 140, content + 200]) {
    model.grow(grown);
    model.settle();
  }
  expect(glided).toEqual([60, 80, 60]);
  // No size event scrolled the list to its end at once, and the follow after the arm stands aside while the glide runs.
  anchor.followEnd();
  expect(model.log).toEqual([]);
});

test("a group that grows in above what the reader is looking at moves nothing they see: a list that is not at its end is left where it is", () => {
  const model = new ScrollViewModel(bottomAnchor(), {
    height: 700,
    content: 2_000,
    y: 600,
  });
  for (let step = 1; step <= 7; step++) {
    model.grow(2_000 + step * 20);
    model.settle();
  }
  expect(model.view.y).toBe(600);
  expect(model.log).toEqual([]);
});
