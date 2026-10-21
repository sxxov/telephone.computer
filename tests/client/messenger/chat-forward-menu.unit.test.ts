import { afterEach, expect, test } from "bun:test";
import { menuActions } from "../../../packages/client/messenger/src/features/conversation/message-menu";
import { call, draw, loadSource, useThemeKind } from "./conversation.support";
import { createElement, pressable } from "./ui.support";
import { contextPreview } from "./ui-native.support";
import { message } from "./read-model.support";

// Forward in the long-press menu (M14): where it is listed, and that its item
// reports the action the screen opens the picker for.

const MessageMenuView = await loadSource(
  "features/conversation/components/MessageMenuView.tsx",
  "MessageMenuView",
);

const can = { canReply: true, canRemember: true };

afterEach(() => {
  contextPreview.available = true;
});

test("Forward is listed after Reply, and the menu's item opens the picker", () => {
  expect(menuActions(message(1), { ...can, canForward: true })).toEqual([
    "reply",
    "forward",
    "copy",
    "select",
    "remember",
  ]);
  expect(menuActions(message(1), can)).not.toContain("forward");
  expect(
    menuActions(message(1, { text: "", media: "m" }), {
      ...can,
      canForward: true,
    }),
  ).toEqual(["reply", "forward"]);
  useThemeKind("ios");
  // The system's own menu, which lists every item as a button (a build without the preview module).
  contextPreview.available = false;
  const calls: string[] = [];
  const tree = draw(MessageMenuView, {
    menu: {
      actions: ["forward"],
      palette: null,
      memories: null,
      onAction: (action: string) => calls.push(action),
      onReact: () => undefined,
      onRemoveReaction: () => undefined,
      onOpenMemory: () => undefined,
      onViewAllMemories: () => undefined,
    },
    preview: createElement("View", { testID: "preview" }),
    children: createElement("View", { testID: "bubble" }),
  });
  call(pressable(tree, "Forward"), "onPress");
  expect(calls).toEqual(["forward"]);
});
