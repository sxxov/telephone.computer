import { expect, test } from "bun:test";
import {
  chatsMade,
  countsText,
  importedChatsText,
  shareText,
} from "../../../packages/client/messenger/src/features/sync/import-progress";
import {
  counts,
  fact,
  importsOf,
  whatsappImport,
} from "./first-run-ui.support";

// What the first run's "Importing Chats" and "You're All Set" say about the
// import onto the phone (C131), in words, from each app's phase and counts.

/** One WhatsApp import in the state, with the code and counts given. */
function whatsapp(
  state: "working" | "done",
  more: Parameters<typeof fact>[2] = {},
) {
  return whatsappImport(fact("history_received", state, more));
}

test("the counts read in one line, and say nothing before anything has arrived", () => {
  expect(
    countsText(
      whatsapp("working", {
        code: "receiving",
        counts: counts(312, 120, 4300),
      }),
    ),
  ).toBe(
    "312 conversations received · 120 chats ready · 4,300 messages loaded",
  );
  expect(
    countsText(
      whatsapp("working", { code: "receiving", counts: counts(1, 1, 1) }),
    ),
  ).toBe("1 conversation received · 1 chat ready · 1 message loaded");
  expect(countsText(whatsapp("working", { code: "waiting_for_phone" }))).toBe(
    "",
  );
});

test("the share is a whole percentage of the chats made while it is known, and nothing before then or once done", () => {
  expect(
    shareText(
      whatsapp("working", { code: "receiving", counts: counts(128, 94, 0) }),
    ),
  ).toBe("73%");
  expect(
    shareText(
      whatsapp("working", {
        code: "creating_chats",
        counts: counts(100, 99, 0),
      }),
    ),
  ).toBe("99%");
  // Nothing received yet: the share is unknown and the bar is indeterminate.
  expect(
    shareText(whatsapp("working", { code: "waiting_for_phone" })),
  ).toBeNull();
  expect(
    shareText(whatsapp("done", { counts: counts(10, 10, 800) })),
  ).toBeNull();
});

test("chats made are summed over the linked apps, and the recap words them", () => {
  const both = importsOf(
    [
      fact("chat_app_linked", "done"),
      fact("history_received", "done", { counts: counts(185, 185, 9000) }),
    ],
    [
      fact("chat_app_linked", "done"),
      fact("history_received", "working", {
        code: "receiving",
        counts: counts(60, 40, 1000),
      }),
    ],
  );
  expect(chatsMade(both.apps)).toBe(225);
  expect(chatsMade([])).toBe(0);
  expect(importedChatsText(0)).toBe("Your chats are still arriving");
  expect(importedChatsText(1)).toBe("1 chat imported");
  expect(importedChatsText(185)).toBe("185 chats imported");
  expect(importedChatsText(12_345)).toBe("12,345 chats imported");
});
