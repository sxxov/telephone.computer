import { expect, test } from "bun:test";
import {
  draw,
  env,
  loadSource,
  nodes,
  styleOf,
  useThemeKind,
} from "./conversation.support";
import { media } from "./media-native.support";
import { onAndroid, onIos } from "./native-conversation.support";
import { createElement } from "./ui.support";

const SwipeToReply = await loadSource(
  "features/conversation/components/SwipeToReply.tsx",
  "SwipeToReply",
);
const SelectedRow = await loadSource(
  "features/conversation/components/SelectedRow.tsx",
  "SelectedRow",
);

// Swipe to reply on both platforms, and Android's selected row (C137).

type Pan = {
  enabled: boolean;
  activeOffsetX: number;
  failOffsetY: readonly number[];
  onUpdate: (event: r<{ translationX: number }>) => void;
  onDeactivate: (event: r<{ translationX: number; canceled: boolean }>) => void;
};

function swipe(enabled = true) {
  const calls: string[] = [];
  const tree = draw(SwipeToReply, {
    enabled,
    onReply: () => calls.push("reply"),
    children: createElement("View", { testID: "message" }),
  });
  const [detector] = nodes(tree, "GestureDetector");
  const pan = (detector?.props.gesture as { config: Pan }).config;
  return { tree, pan, calls };
}

test("a drag right swipes the message; a drag up or down is the timeline's scroll and a drag left does nothing", () => {
  useThemeKind("android");
  onAndroid();
  const { pan, tree } = swipe();
  expect(pan.enabled).toBe(true);
  // A single positive offset activates only past 12 points to the right.
  expect(pan.activeOffsetX).toBe(12);
  expect(pan.failOffsetY).toEqual([-10, 10]);
  // The message itself is inside, and the Reply symbol waits behind it, hidden from screen readers.
  const ids = nodes(tree, "View").map((node) => node.props.testID);
  expect(ids).toContain("message");
  const behind = nodes(tree, "Animated.View")[0]!;
  expect(behind.props.pointerEvents).toBe("none");
  expect(behind.props.accessibilityElementsHidden).toBe(true);
  onIos();
});

test("crossing the reply distance plays one haptic, and letting go past it replies; the message springs back either way", () => {
  useThemeKind("android");
  onAndroid();
  media.haptics.length = 0;
  media.springs.length = 0;
  const { pan, calls } = swipe();
  pan.onUpdate({ translationX: 30 });
  expect(media.haptics).toEqual([]);
  pan.onUpdate({ translationX: 70 });
  pan.onUpdate({ translationX: 90 });
  // One tick as it crosses, not one per frame past it.
  expect(media.haptics).toEqual(["segment-tick"]);
  pan.onDeactivate({ translationX: 90, canceled: false });
  expect(calls).toEqual(["reply"]);
  expect(media.springs).toEqual([0]);
  // A shorter swipe: no haptic, no reply.
  pan.onUpdate({ translationX: 40 });
  pan.onDeactivate({ translationX: 40, canceled: false });
  expect(calls).toEqual(["reply"]);
  // A crossing again ticks again; a cancelled swipe never replies.
  pan.onUpdate({ translationX: 80 });
  pan.onDeactivate({ translationX: 80, canceled: true });
  expect(calls).toEqual(["reply"]);
  expect(media.haptics).toEqual(["segment-tick", "segment-tick"]);
  onIos();
});

test("on iOS the crossing is a light impact", () => {
  useThemeKind("ios");
  onIos();
  media.haptics.length = 0;
  const { pan } = swipe();
  pan.onUpdate({ translationX: 64 });
  expect(media.haptics).toEqual(["impact light"]);
});

test("a message that cannot be replied to does not swipe", () => {
  useThemeKind("ios");
  expect(swipe(false).pan.enabled).toBe(false);
});

test("Android's selected row is grey across the whole width, out past the timeline's padding, with a checked Material checkbox at its left", () => {
  useThemeKind("android");
  onAndroid();
  const incoming = draw(SelectedRow, {
    mine: false,
    children: createElement("View", { testID: "row" }),
  });
  const [highlight] = nodes(incoming, "View");
  expect(styleOf(highlight!)).toMatchObject({
    marginHorizontal: -16,
    paddingHorizontal: 16,
    backgroundColor: env.theme.tokens.accent,
  });
  const [checkbox] = nodes(incoming, "Checkbox");
  expect(checkbox?.props.value).toBe(true);
  // An incoming message moves right for the checkbox by a transform, so its bubble keeps its width and its lines.
  const moved = nodes(incoming, "View").find(
    (node) => styleOf(node).transform !== undefined,
  );
  expect(styleOf(moved!).transform).toEqual([{ translateX: 36 }]);
  expect(styleOf(moved!).width).toBeUndefined();
  // The user's own message, on the right, has room already.
  const mine = draw(SelectedRow, {
    mine: true,
    children: createElement("View", { testID: "row" }),
  });
  expect(
    nodes(mine, "View").some((node) => styleOf(node).transform !== undefined),
  ).toBe(false);
  expect(nodes(mine, "Checkbox")).toHaveLength(1);
  onIos();
});
