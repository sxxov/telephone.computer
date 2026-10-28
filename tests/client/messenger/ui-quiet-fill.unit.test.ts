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

// A quiet control on iOS is plain Liquid Glass (C147), so it has no fill that could vanish into the surface it is on
// (AD2-1: a callout on the plain page in light is the inset grey itself, which left a flat button the same grey, read as
// loose bold text): the system draws the glass over whatever is under it. The tests pin the rule, not a look.

const { SurfaceContext } =
  (await import("../../../packages/client/messenger/src/ui/primitives/surfaceContext")) as {
    SurfaceContext: unknown;
  };
const Callout = await load("feedback/Callout.tsx", "Callout");
const Button = await load("controls/index.ts", "Button");
const Surface = await load("primitives/Surface.tsx", "Surface");

const noop = () => undefined;

/** What a button draws behind its words on iOS: its glass (none for a flat fill of its own, which no button has). */
function capsuleLook(tree: unknown) {
  const capsule = nodes(tree, "HStack").find((node: r<Node>) =>
    modifiersOf(node).some((modifier) => modifier.$type === "glassEffect"),
  );
  return {
    glass:
      capsule === undefined
        ? undefined
        : modifiersOf(capsule).find((m) => m.$type === "glassEffect")?.glass,
    flat: nodes(tree, "HStack").some((node: r<Node>) =>
      modifiersOf(node).some((modifier) => modifier.$type === "background"),
    ),
  };
}

const PLAIN = { glass: { variant: "regular", interactive: true }, flat: false };

test("a button on the iOS plain page's callout, where the container is the inset grey in light, is plain glass, as on the page itself: no fill of its own to lose against the container (AD2-1, C147)", () => {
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
    expect(capsuleLook(onPlain), kind).toEqual(PLAIN);
    const onPage = draw(Surface, {
      level: "base",
      children: createElement(Button, { label: "Continue", onPress: noop }),
    });
    expect(capsuleLook(onPage), kind).toEqual(PLAIN);
  }
});

test("a button inside any inset surface is the same plain glass, in both appearances and both contexts (AD2-1, C147)", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    for (const context of [undefined, "modal"] as const) {
      const tree = draw(Surface, {
        level: "inset",
        ...(context === undefined ? {} : { context }),
        children: createElement(Button, {
          label: "Keep paused",
          onPress: noop,
        }),
      });
      expect(capsuleLook(tree), `${kind} ${String(context)}`).toEqual(PLAIN);
    }
  }
});
