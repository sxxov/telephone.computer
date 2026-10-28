import { afterEach, expect, test } from "bun:test";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import type { Scheme } from "../../../packages/client/messenger/src/ui/theme/spec";
import { drawnSpec, luminance } from "./ui-colour.support";
import { kitModule } from "./ui-kit.support";
import {
  createElement,
  draw,
  env,
  load,
  nodes,
  pressedStyle,
  styleOf,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The surface and layout primitives' contract (ui-library.md §7.1, §9.4):
// Surface resolves its level in its container's context, raised always
// lighter (R-1), and publishes where it sits; Box and Stack lay out by role
// only; Touchable owns the pressed, busy and disabled layers of every control
// the kit draws (DC-30). Each on iOS and on Android.

const Surface = await load("primitives/index.ts", "Surface");
const Box = await load("primitives/index.ts", "Box");
const Stack = await load("primitives/index.ts", "Stack");
const Text = await load("primitives/index.ts", "Text");
const Touchable = await load("primitives/index.ts", "Touchable");
const { SurfaceContext } = (await kitModule(
  "primitives/surfaceContext.ts",
)) as unknown as {
  SurfaceContext: { _currentValue: unknown };
};

const PLATFORMS: readonly ThemeKind[] = ["ios", "android"];

afterEach(() => {
  useThemeKind("ios");
  env.system.os = "ios";
});

function onEach(check: (kind: ThemeKind) => void): void {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    env.system.os = kind === "android" ? "android" : "ios";
    check(kind);
  }
}

const el = (
  component: Component,
  props: r<Record<string, unknown>>,
  ...children: readonly unknown[]
) =>
  createElement(component, {
    ...props,
    ...(children.length === 0 ? {} : { children }),
  });

/** The fills of the surfaces in a tree, outermost first. */
const fills = (tree: unknown) =>
  nodes(tree, "View").map((node: r<Node>) => styleOf(node).backgroundColor);

type Pair = { scope: "screen" | "modal"; level: "base" | "raised" | "inset" };

/** Which ladder role a drawn fill is, on this theme. */
function roleOf(fill: unknown): Pair {
  for (const scope of ["screen", "modal"] as const)
    for (const level of ["base", "raised", "inset"] as const)
      if (env.theme.color.surface[scope][level] === fill)
        return { scope, level };
  throw new Error("Not a ladder fill");
}

const lightness = (kind: ThemeKind, scheme: Scheme, pair: r<Pair>): number =>
  luminance(
    drawnSpec(
      kind.startsWith("android") ? "android" : "ios",
      scheme,
      COLOR_ROLES.surface[pair.scope][pair.level],
    ),
  );

test("Surface: each level takes its context's pair: the screen's on a page, the modal's in a sheet", () => {
  onEach((kind) => {
    const { screen, modal } = env.theme.color.surface;
    const levels = ["base", "raised", "inset"] as const;
    expect({
      kind,
      screen: levels.map((level) => fills(draw(Surface, { level }))[0]),
    }).toEqual({ kind, screen: levels.map((level) => screen[level]) });
    const sheet = draw(Surface, {
      level: "base",
      context: "modal",
      children: levels.map((level) => el(Surface, { level, key: level })),
    });
    expect({ kind, modal: fills(sheet) }).toEqual({
      kind,
      modal: [modal.base, modal.base, modal.raised, modal.inset],
    });
  });
});

test("Surface: raised is lighter than the surface it sits on, in light and dark, on a page, in a card and in a sheet (R-1)", () => {
  const trees = {
    page: () =>
      draw(Surface, {
        level: "base",
        children: el(Surface, { level: "raised" }),
      }),
    card: () =>
      draw(Surface, {
        level: "raised",
        children: el(Surface, { level: "raised" }),
      }),
    sheet: () =>
      draw(Surface, {
        level: "base",
        context: "modal",
        children: el(Surface, { level: "raised" }),
      }),
    scrim: () =>
      draw(Surface, {
        level: "scrim",
        children: el(Surface, {
          level: "base",
          children: el(Surface, { level: "raised" }),
        }),
      }),
  };
  // Each platform in each appearance: Android's light and dark fills are values of their own.
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    useThemeKind(kind);
    const scheme: Scheme = kind.endsWith("dark") ? "dark" : "light";
    for (const [name, tree] of Object.entries(trees)) {
      const [outer, inner] = fills(tree()).slice(-2).map(roleOf) as [
        Pair,
        Pair,
      ];
      const step =
        lightness(kind, scheme, inner) / lightness(kind, scheme, outer);
      // White is the top of the light ladder: a card in a card is as light as it, never darker.
      const nestedWhite = name === "card" && scheme === "light";
      expect({
        kind,
        name,
        lighter: nestedWhite ? step >= 1 : step > 1,
      }).toEqual({ kind, name, lighter: true });
    }
  }
});

test("Surface: it publishes where it sits, so what is inside reads its context, level and colour", () => {
  onEach((kind) => {
    let seen: unknown;
    const Reader = () => {
      seen = SurfaceContext._currentValue;
      return null;
    };
    draw(Surface, {
      level: "base",
      context: "modal",
      children: el(Surface, {
        level: "raised",
        children: createElement(Reader, {}),
      }),
    });
    expect({ kind, seen }).toEqual({
      kind,
      seen: {
        scope: "modal",
        level: "raised",
        fill: env.theme.color.surface.modal.raised,
      },
    });
    draw(Surface, { level: "scrim", children: createElement(Reader, {}) });
    expect({ kind, seen }).toEqual({
      kind,
      seen: {
        scope: "modal",
        level: "scrim",
        fill: env.theme.color.scrim.modal,
      },
    });
  });
});

test("Surface: the scrim fills what it covers in the modal scrim, square; shape, padding and layout come from roles", () => {
  onEach((kind) => {
    const scrim = styleOf(
      nodes(draw(Surface, { level: "scrim" }), "View")[0] as Node,
    );
    expect({
      kind,
      scrim: [scrim.position, scrim.backgroundColor, scrim.borderRadius],
    }).toEqual({
      kind,
      scrim: ["absolute", env.theme.color.scrim.modal, undefined],
    });
    const card = styleOf(
      nodes(draw(Surface, { level: "raised" }), "View")[0] as Node,
    );
    const square = styleOf(
      nodes(
        draw(Surface, { level: "raised", shape: "none" }),
        "View",
      )[0] as Node,
    );
    const page = styleOf(
      nodes(draw(Surface, { level: "base" }), "View")[0] as Node,
    );
    expect([card.borderRadius, square.borderRadius, page.borderRadius]).toEqual(
      [env.theme.radius.card, undefined, undefined],
    );
    const padded = styleOf(
      nodes(
        draw(Surface, {
          level: "raised",
          padding: { horizontal: "screenMargin", vertical: "item" },
          layout: { margin: "section" },
        }),
        "View",
      )[0] as Node,
    );
    expect({
      kind,
      padded: [padded.paddingLeft, padded.paddingTop, padded.marginTop],
    }).toEqual({
      kind,
      padded: [
        env.theme.layout.screenMargins.list,
        env.theme.layout.item,
        env.theme.layout.section,
      ],
    });
  });
});

test("Box and Stack: padding, gap, direction, alignment, wrapping and placement come from roles on both platforms", () => {
  onEach((kind) => {
    const { layout } = env.theme;
    const box = styleOf(
      nodes(
        draw(Box, {
          padding: "section",
          layout: { flex: "fill", align: "center" },
        }),
        "View",
      )[0] as Node,
    );
    expect({
      kind,
      box: [box.paddingTop, box.paddingLeft, box.flex, box.alignSelf],
    }).toEqual({
      kind,
      box: [layout.section, layout.section, 1, "center"],
    });
    const plain = styleOf(nodes(draw(Stack, {}), "View")[0] as Node);
    const stack = styleOf(
      nodes(
        draw(Stack, {
          direction: "horizontal",
          gap: "item",
          align: "center",
          justify: "between",
          wrap: true,
          padding: { top: "item" },
        }),
        "View",
      )[0] as Node,
    );
    expect({
      kind,
      plain: [plain.flexDirection, plain.gap, plain.flexWrap],
      stack: [
        stack.flexDirection,
        stack.gap,
        stack.alignItems,
        stack.justifyContent,
        stack.flexWrap,
        stack.paddingTop,
      ],
    }).toEqual({
      kind,
      plain: ["column", undefined, undefined],
      stack: [
        "row",
        layout.item,
        "center",
        "space-between",
        "wrap",
        layout.item,
      ],
    });
    expect(
      styleOf(nodes(draw(Stack, { gap: "section" }), "View")[0] as Node).gap,
    ).toBe(layout.section);
  });
});

test("Stack wrap at large text: one line until the text reaches the layout's large size, then each child on a line of its own at the stack's width", () => {
  onEach((kind) => {
    const { largeTextFrom } = env.theme.layout;
    expect({ kind, large: largeTextFrom > 1 }).toEqual({ kind, large: true });
    const at = (fontScale: number) => {
      env.window.fontScale = fontScale;
      const style = styleOf(
        nodes(
          draw(Stack, {
            direction: "horizontal",
            gap: "item",
            align: "center",
            wrap: "largeText",
          }),
          "View",
        )[0] as Node,
      );
      env.window.fontScale = 1;
      return [style.flexDirection, style.alignItems, style.flexWrap];
    };
    expect({ kind, line: at(1) }).toEqual({
      kind,
      line: ["row", "center", undefined],
    });
    expect({ kind, line: at(largeTextFrom - 0.01) }).toEqual({
      kind,
      line: ["row", "center", undefined],
    });
    expect({ kind, lines: at(largeTextFrom) }).toEqual({
      kind,
      lines: ["column", undefined, undefined],
    });
    // A vertical stack is one child to a line already.
    env.window.fontScale = 2;
    const vertical = styleOf(
      nodes(
        draw(Stack, { wrap: "largeText", align: "center" }),
        "View",
      )[0] as Node,
    );
    env.window.fontScale = 1;
    expect(vertical.alignItems).toBe("center");
  });
});

/** The pressable a Touchable draws, and its content's text colour. */
function touchable(props: r<Record<string, unknown>>) {
  const tree = draw(Touchable, {
    onPress: () => undefined,
    children: el(Text, { textStyle: "body", children: "Open" }),
    ...props,
  });
  const pressable = nodes(tree, "Pressable")[0] as Node;
  const label = nodes(tree, "Text")[0] as Node;
  return { pressable, colour: styleOf(label).color };
}

test("Touchable: pressed is the platform's layer: iOS highlights a row and dims a control, Android ripples in the pressed colour", () => {
  onEach((kind) => {
    const { state } = env.theme.color;
    const control = touchable({}).pressable;
    const row = touchable({ feedback: "row" }).pressable;
    expect(styleOf(control).backgroundColor).toBeUndefined();
    if (kind === "ios") {
      expect(pressedStyle(control).opacity).toBe(
        env.theme.state.pressedOpacity,
      );
      expect(pressedStyle(row).backgroundColor).toBe(state.pressed);
      expect(control.props.android_ripple).toBeUndefined();
    } else {
      expect(control.props.android_ripple).toEqual({ color: state.pressed });
      expect(pressedStyle(control).opacity).toBeUndefined();
    }
  });
});

test("Touchable: busy takes no press and dims the control on both platforms, with no pressed band held (K-6); it is not drawn as disabled", () => {
  onEach((kind) => {
    const { pressable, colour } = touchable({ busy: true, feedback: "row" });
    expect({
      kind,
      blocked: pressable.props.disabled,
      state: pressable.props.accessibilityState,
      band: styleOf(pressable).backgroundColor,
      dim: styleOf(pressable).opacity,
      colour,
    }).toEqual({
      kind,
      blocked: true,
      state: { disabled: false, busy: true },
      band: undefined,
      dim: env.theme.state.pressedOpacity,
      colour: env.theme.color.text.primary,
    });
  });
});

test("Touchable: disabled takes no press, says so, and draws its content and fills in the one disabled look", () => {
  onEach((kind) => {
    const { pressable, colour } = touchable({ disabled: true });
    expect({
      kind,
      blocked: pressable.props.disabled,
      state: pressable.props.accessibilityState,
      colour,
    }).toEqual({
      kind,
      blocked: true,
      state: { disabled: true, busy: false },
      colour: env.theme.color.text.disabled,
    });
    const filled = draw(Touchable, {
      onPress: () => undefined,
      disabled: true,
      children: el(Surface, { level: "raised" }),
    });
    expect(fills(filled)).toEqual([env.theme.color.state.disabledFill]);
    expect(touchable({}).colour).toBe(env.theme.color.text.primary);
  });
});

test("Touchable: its press, long press, role, checked state, label, hint and placement reach the pressable", () => {
  onEach((kind) => {
    const pressed: string[] = [];
    const { pressable } = touchable({
      onPress: () => pressed.push("press"),
      onLongPress: () => pressed.push("long"),
      accessibilityRole: "radio",
      checked: true,
      accessibilityLabel: "Monthly",
      accessibilityHint: "Picks the plan",
      layout: { margin: "item" },
    });
    (pressable.props.onPress as () => void)();
    (pressable.props.onLongPress as () => void)();
    expect({
      kind,
      pressed,
      role: pressable.props.accessibilityRole,
      checked: (pressable.props.accessibilityState as { checked?: boolean })
        .checked,
      label: pressable.props.accessibilityLabel,
      hint: pressable.props.accessibilityHint,
      margin: styleOf(pressable).marginTop,
    }).toEqual({
      kind,
      pressed: ["press", "long"],
      role: "radio",
      checked: true,
      label: "Monthly",
      hint: "Picks the plan",
      margin: env.theme.layout.item,
    });
    expect(touchable({}).pressable.props.accessibilityRole).toBe("button");
  });
});

const Avatar = await load("identity/Avatar.tsx", "Avatar");
const { marks } = (await kitModule("theme/marks.ts")) as {
  marks: (theme: unknown) => { avatar: Record<string, { corner: number }> };
};

test("an avatar's corner mark is no ring in the colour of the surface it sits on: the face is cut out for it, so any surface, a pressed row or a selected one shows through", () => {
  onEach((kind) => {
    const corner = marks(env.theme).avatar.list?.corner;
    const ringOf = (tree: unknown) =>
      nodes(tree, "View")
        .map((node: r<Node>) => styleOf(node))
        .find((style) => style.width === corner && style.padding !== undefined)
        ?.backgroundColor;
    const holeOf = (tree: unknown) =>
      nodes(nodes(tree, "Mask")[0], "Circle").map((circle: r<Node>) => ({
        fill: circle.props.fill,
        r: circle.props.r,
      }));
    const avatar = el(Avatar, { name: "Ben", size: "list", addBadge: true });
    const on = (props: r<Record<string, unknown>>) =>
      draw(Surface, { ...props, children: avatar });
    const size = env.theme.size.avatar.list;
    const scale = 100 / size;
    for (const tree of [
      draw(Avatar, { name: "Ben", size: "list", addBadge: true }),
      on({ level: "base" }),
      on({ level: "raised" }),
      on({ level: "base", context: "modal" }),
    ]) {
      expect({ kind, ring: ringOf(tree) }).toEqual({ kind, ring: undefined });
      expect(holeOf(tree)).toEqual([
        { fill: "black", r: ((corner ?? 0) / 2) * scale },
      ]);
    }
  });
});
