import { expect, test } from "bun:test";
import {
  draw,
  env,
  everyNode,
  load,
  modifiersOf,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import "./ui-kit.support";

// C146 and T13 on iOS glass: the words of a button or a tile that arrive fade in on one ramp of their own (on the glyph and
// the words themselves, never on the stack the glass is drawn on), a header's tiles whose actions do not wait on the read
// are whole from the first frame, and a tile's glyph and label are centred in it.

const Button = await load("controls/Button.tsx", "Button");
const FormProfile = await load("screens/FormProfile.tsx", "FormProfile");
// `ProfileHeader.pending` is the kit's `pendingProfile`.
const pendingProfile = (await load(
  "patterns/ProfileSkeleton.tsx",
  "pendingProfile",
)) as unknown as (
  shape: r<{ space?: boolean; actions?: number | readonly unknown[] }>,
) => r<Record<string, unknown>>;

const noop = () => undefined;

function types(node: r<Node>): string[] {
  return modifiersOf(node).map(
    (modifier: r<{ $type: string }>) => modifier.$type,
  );
}

/** The views a tree draws glass on. */
function glassOf(tree: unknown): Node[] {
  return everyNode(tree).filter((node: r<Node>) =>
    types(node).includes("glassEffect"),
  );
}

/** The glyphs and words in a tree: the leaves that fade. */
function leaves(tree: unknown): Node[] {
  return [...nodes(tree, "SwiftImage"), ...nodes(tree, "SwiftText")];
}

test("iOS: a pending button's words fade in on their own leaves, and its glass stack never takes the opacity", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const props = { label: "Upgrade", icon: "forward", onPress: noop };
  const pending = draw(Button, { ...props, pending: true });
  const glass = glassOf(pending);
  expect(glass).toHaveLength(1);
  expect(types(glass[0]!)).not.toContain("opacity");
  expect(types(glass[0]!)).not.toContain("animation");
  expect(leaves(pending).length).toBeGreaterThan(1);
  for (const leaf of leaves(pending)) {
    expect(types(leaf)).toContain("opacity");
    expect(types(leaf)).toContain("animation");
  }
  // A button that never waited draws plain leaves.
  for (const leaf of leaves(draw(Button, props)))
    expect(types(leaf)).not.toContain("opacity");
});

const INVITE = {
  key: "invite",
  label: "Invite",
  icon: "invite",
  onPress: noop,
};
const SHARE = {
  key: "share",
  label: "Share",
  icon: "openInApp",
  onPress: noop,
};

/** The tiles' labels in a drawn profile header: the words under a glyph, in a tile. */
function tileLabels(tree: unknown): Node[] {
  return nodes(tree, "SwiftText").filter((node: r<Node>) =>
    types(node).includes("lineLimit"),
  );
}

test("iOS: tiles whose actions do not wait on the read are whole in the pending header; stand-ins fade in when they arrive", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const whole = draw(
    FormProfile,
    pendingProfile({ actions: [INVITE, SHARE], space: true }),
  );
  expect(text(whole)).toContain("Invite");
  expect(text(whole)).toContain("Share");
  expect(tileLabels(whole)).toHaveLength(2);
  for (const label of tileLabels(whole))
    expect(types(label)).not.toContain("opacity");
  // Stand-ins: the glyph and label are there for the glass's size, unseen, ready to fade in on the one ramp.
  const waiting = draw(
    FormProfile,
    pendingProfile({ actions: 2, space: true }),
  );
  expect(tileLabels(waiting)).toHaveLength(2);
  for (const label of tileLabels(waiting)) {
    expect(types(label)).toContain("opacity");
    expect(types(label)).toContain("animation");
  }
  // The ink covers the face and the waiting tiles; the whole tiles have none over them.
  const covers = (tree: unknown) => nodes(tree, "Animated.View").length;
  expect(covers(waiting)).toBeGreaterThan(covers(whole));
});

test("iOS: a tile's glyph and label are centred in it, so the room above the glyph and below the label is one", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const tree = draw(
    FormProfile,
    pendingProfile({ actions: [INVITE, SHARE], space: true }),
  );
  const glass = glassOf(tree);
  expect(glass).toHaveLength(2);
  for (const tile of glass) {
    const frame = modifiersOf(tile).find(
      (modifier: r<{ $type: string }>) => modifier.$type === "frame",
    );
    expect(frame).toMatchObject({ maxHeight: Infinity, alignment: "center" });
  }
});
