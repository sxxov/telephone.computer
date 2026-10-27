import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  modifiersOf,
  nodes,
  useThemeKind,
  type Node,
} from "./ui.support";

// A quiet control sits on the inset fill of the surface it is on (AD2-1), and
// where that surface is the inset grey itself it takes the one role set apart
// from it (`surface.onInset`): a callout on the iOS plain page in light, whose
// raised tone is the inset grey, left its buttons the same grey, so a button
// read as loose bold text. The tests pin the rule, not a look.

const { SurfaceContext } =
  (await import("../../../packages/client/messenger/src/ui/primitives/surfaceContext")) as {
    SurfaceContext: unknown;
  };
const Callout = await load("feedback/Callout.tsx", "Callout");
const Button = await load("controls/index.ts", "Button");
const Surface = await load("primitives/Surface.tsx", "Surface");

const noop = () => undefined;

/** The fills a capsule draws, behind its words. */
function capsuleFills(tree: unknown): unknown[] {
  const capsule = nodes(tree, "HStack").find((node: r<Node>) =>
    modifiersOf(node).some((modifier) => modifier.$type === "background"),
  );
  return capsule === undefined
    ? []
    : modifiersOf(capsule)
        .filter((modifier) => modifier.$type === "background")
        .map((modifier) => modifier.style);
}

test("a button on the iOS plain page's callout takes the on-inset fill in light, where its container is the inset grey; in dark, and on the page, the inset fill of its surface (AD2-1)", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const plain = { scope: "screen", level: "base", fill: surface.plain };
    const callout = createElement(Callout, {
      body: "Your chats arrive while it is open.",
      action: { label: "Learn more", onPress: noop },
    });
    const onPlain = draw(
      () => createElement(SurfaceContext, { value: plain, children: callout }),
      {},
    );
    // Light: the callout is the inset grey itself, so its button is not. Dark: the callout is raised, its button inset.
    expect(capsuleFills(onPlain), kind).toEqual([
      kind === "ios" ? surface.onInset : surface.screen.inset,
    ]);
    const onPage = draw(Surface, {
      level: "base",
      children: createElement(Button, { label: "Continue", onPress: noop }),
    });
    expect(capsuleFills(onPage), kind).toEqual([surface.screen.inset]);
  }
});

test("a button inside any inset surface is set apart from it, in both appearances and both contexts (AD2-1)", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    for (const context of [undefined, "modal"] as const) {
      const tree = draw(Surface, {
        level: "inset",
        ...(context === undefined ? {} : { context }),
        children: createElement(Button, {
          label: "Keep paused",
          onPress: noop,
        }),
      });
      expect(capsuleFills(tree), `${kind} ${String(context)}`).toEqual([
        surface.onInset,
      ]);
    }
  }
});
