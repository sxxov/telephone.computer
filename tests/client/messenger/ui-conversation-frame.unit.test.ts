import { expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  draw,
  env,
  everyNode,
  mount,
  nodes,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";
import { scrollEdge } from "./ui-native.support";
import { COMPOSER } from "../../../packages/client/messenger/src/ui/theme/composer";

// The bar over a conversation (AD0-51): the system's soft scroll edge effect on iOS, not the automatic style that drew a
// lighter band with a hard edge and a divider under the bar, which read as a white title bar over the page.

const domain = await kitModule("domain/conversation/index.ts");
const ConversationFrame = domain.ConversationFrame as Component;

/** The options the frame gave its route. */
function barOf(tree: unknown): Record<string, unknown> {
  return Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node: r<Node>) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
}

test("on iOS a conversation's bar is transparent with the soft scroll edge effect, on the page's own tone", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    env.system.os = "ios";
    const tree = draw(ConversationFrame, { children: "Page" });
    expect(barOf(tree)).toEqual({
      headerTransparent: true,
      scrollEdgeEffects: { top: "soft" },
    });
    expect(nodes(tree, "GestureHandlerRootView")).toHaveLength(1);
    // The screen option reaches only a scroll view that is the first descendant, so the page marks its own timeline's top edge soft too.
    scrollEdge.available = true;
    const [mark] = nodes(
      draw(ConversationFrame, { children: "Page" }),
      "ScrollEdgeView",
    );
    expect(mark?.props).toMatchObject({ edge: "top", pointerEvents: "none" });
    // A build without the module draws no mark, and Android none.
    scrollEdge.available = false;
    expect(
      nodes(draw(ConversationFrame, { children: "Page" }), "ScrollEdgeView"),
    ).toHaveLength(0);
    scrollEdge.available = true;
  }
});

/** What the frame offers its timeline: whether messages are under the bar, and the way to tell it so (the provider's value). */
function barUnder(tree: unknown): {
  under: boolean;
  report: (offset: number) => void;
} {
  const provider = everyNode(tree).find(
    (node: r<Node>) =>
      typeof (node.props.value as { report?: unknown } | undefined)?.report ===
      "function",
  );
  return (provider as Node).props.value as ReturnType<typeof barUnder>;
}

test("on Android the bar is the page's tone at rest and steps to its scrolled tone once the timeline has scrolled under it, as the page headers do (AD4-19)", () => {
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    env.system.os = "android";
    const { surface } = env.theme.color;
    // One step lighter than the page in both looks (OWN-8): the theme's bar role.
    const scrolled = surface.bar.screen;
    const frame = mount(ConversationFrame, { children: "Page" });
    expect(barOf(frame.tree)).toEqual({
      headerStyle: { backgroundColor: surface.conversation.canvas },
    });
    expect(nodes(frame.tree, "ScrollEdgeView")).toHaveLength(0);
    // A rest (or a dp of jitter) is not a scroll.
    barUnder(frame.tree).report(0);
    barUnder(frame.tree).report(1);
    frame.flush();
    expect(barOf(frame.tree)).toEqual({
      headerStyle: { backgroundColor: surface.conversation.canvas },
    });
    barUnder(frame.tree).report(240);
    frame.flush();
    expect(barUnder(frame.tree).under).toBe(true);
    expect(barOf(frame.tree)).toEqual({
      headerStyle: { backgroundColor: scrolled },
    });
    // Back at the top of the timeline the bar is the page's again.
    barUnder(frame.tree).report(0);
    frame.flush();
    expect(barOf(frame.tree)).toEqual({
      headerStyle: { backgroundColor: surface.conversation.canvas },
    });
  }
  env.system.os = "ios";
});

test("on iOS the frame keeps no scrolled tone: the system's edge effect fades what runs under the bar", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const frame = mount(ConversationFrame, { children: "Page" });
  barUnder(frame.tree).report(240);
  frame.flush();
  expect(barUnder(frame.tree).under).toBe(false);
  expect(barOf(frame.tree)).toEqual({
    headerTransparent: true,
    scrollEdgeEffects: { top: "soft" },
  });
});

const { HeaderHeightContext } = (await import(
  realpathSync(
    Bun.resolveSync(
      "expo-router/react-navigation",
      fileURLToPath(
        new URL(
          "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
          import.meta.url,
        ),
      ),
    ),
  )
)) as { HeaderHeightContext: { _currentValue: number | undefined } };

test("on iOS the soft edge under the bar is a blur of the system's material from the screen's top, and the page's tone and ramp only under Reduce Transparency (C147, W4-EDGE-2)", async () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const was = HeaderHeightContext._currentValue;
  HeaderHeightContext._currentValue = 96;
  scrollEdge.available = true;
  const blurred = draw(ConversationFrame, { children: "Page" });
  const [blur] = nodes(blurred, "BarBlurView");
  // Near-opaque for the status bar's height, full to the controls' lower edge and fading to clear over the blur's own length below it; it takes no touch.
  expect(blur?.props).toMatchObject({
    from: "top",
    solid: env.insets.top,
    ramp: COMPOSER.ios.blurFade,
    pointerEvents: "none",
  });
  expect(blur?.props.style).toMatchObject({ top: 0, height: 96 + 24 });
  expect(nodes(blurred, "Svg")).toHaveLength(0);
  // Reduce Transparency, once the system has said so: the plain tone and its ramp.
  env.native.reduceTransparency = true;
  const frame = mount(ConversationFrame, { children: "Page" });
  frame.flush();
  await Promise.resolve();
  frame.flush();
  env.native.reduceTransparency = false;
  expect(nodes(frame.tree, "BarBlurView")).toHaveLength(0);
  expect(nodes(frame.tree, "Svg")).toHaveLength(1);
  // A build without the module draws the plain tone and ramp too.
  scrollEdge.available = false;
  const plain = draw(ConversationFrame, { children: "Page" });
  expect(nodes(plain, "BarBlurView")).toHaveLength(0);
  expect(nodes(plain, "Svg")).toHaveLength(1);
  scrollEdge.available = true;
  HeaderHeightContext._currentValue = was;
});
