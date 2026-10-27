import { expect, test } from "bun:test";
import {
  draw,
  env,
  nodes,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";
import { scrollEdge } from "./ui-native.support";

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

test("on Android the frame asks nothing of the bar: the top app bar is the page's own colour and flat", () => {
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    env.system.os = "android";
    const tree = draw(ConversationFrame, { children: "Page" });
    expect(barOf(tree)).toEqual({});
    expect(nodes(tree, "ScrollEdgeView")).toHaveLength(0);
  }
  env.system.os = "ios";
});
