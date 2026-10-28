import { expect, test } from "bun:test";
import { kitModule, words } from "./ui-kit.support";
import {
  draw,
  env,
  load,
  modifierOf,
  mount,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The feedback components (ui-library.md §7.7): one callout for every
// explanation (§0 R-10), and the native progress and waiting indicators, each
// drawn from roles on iOS and on Android.

const Callout = await load("feedback/Callout.tsx", "Callout");
const Progress = await load("feedback/Progress.tsx", "Progress");
const Spinner = await load("feedback/Spinner.tsx", "SpinnerView");
const GatedSpinner = await load("feedback/Spinner.tsx", "Spinner");
const StepProgress = await load("feedback/StepProgress.tsx", "StepProgress");
const PageDots = await load("feedback/PageDots.tsx", "PageDots");

const { marks } = (await kitModule("theme/marks.ts")) as {
  marks: (theme: unknown) => {
    callout: { padding: number };
    spinner: { small: number; large: number; stroke: number };
    dot: { size: number };
  };
};
const { concentric } = (await kitModule("theme/radius.ts")) as {
  concentric: (outer: number, inset: number) => number;
};

const PLATFORMS: readonly ThemeKind[] = ["ios", "android"];

/** The element a screen reader hears as the callout's words. */
const spokenWords = (tree: unknown): Node | undefined =>
  nodes(tree, "View").find(
    (node: r<Node>) => node.props.accessibilityLiveRegion === "polite",
  );

test("a callout is a raised surface whose words are one live element, its tone in its glyph", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const tree = draw(Callout, {
      title: "Keep this page open",
      body: "Your chats arrive while it is open.",
    }) as Node;
    // The kit's Surface: its first view, under the SurfaceContext it publishes.
    expect(styleOf(nodes(tree, "View")[0]!).backgroundColor).toBe(
      env.theme.color.surface.screen.raised,
    );
    expect(spokenWords(tree)?.props).toMatchObject({
      accessible: true,
      accessibilityLabel:
        "Keep this page open. Your chats arrive while it is open.",
    });
    expect(nodes(tree, "SymbolView")).toHaveLength(0);
    const inks = (["info", "warning", "destructive"] as const).map((tone) => {
      const toned = draw(Callout, { tone, body: "Words." });
      const [glyph] = nodes(toned, "SymbolView");
      return glyph?.props.tintColor;
    });
    expect(inks).toEqual([
      env.theme.color.text.primary,
      env.theme.color.status.offline,
      env.theme.color.status.destructive,
    ]);
    const own = draw(Callout, { tone: "info", icon: "lock", body: "Words." });
    expect(symbols(own, "lock")).toHaveLength(1);
  }
});

test("a destructive callout draws its title in the destructive colour", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const tree = draw(Callout, {
      tone: "destructive",
      title: "This cannot be undone",
      body: "Deleting the Space removes it for everyone.",
    });
    const [title] = nodes(tree, "Text").filter(
      (node: r<Node>) => text(node) === "This cannot be undone",
    );
    expect(styleOf(title!).color).toBe(env.theme.color.status.destructive);
  }
});

test("a callout's demo picture and action sit in its words' column", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const tree = draw(Callout, {
      body: "The call keeps going in a small window.",
      media: {
        source: { uri: "file:///demo.png" },
        accessibilityLabel: "A call in a small window",
      },
      action: { label: "Turn it on", onPress: () => pressed.push("on") },
    });
    const [picture] = nodes(tree, "Image");
    expect(picture?.props).toMatchObject({
      source: { uri: "file:///demo.png" },
      accessibilityLabel: "A call in a small window",
    });
    expect(styleOf(picture!)).toMatchObject({
      width: "100%",
      borderRadius: concentric(
        env.theme.radius.card,
        marks(env.theme).callout.padding,
      ),
    });
    expect(words(tree)).toContain("Turn it on");
    (pressable(tree, "Turn it on").props.onPress as () => void)();
    expect(pressed).toEqual(["on"]);
  }
});

test("a callout announces its words when they change, not when it first shows", () => {
  useThemeKind("ios");
  env.native.announced.length = 0;
  const callout = mount(Callout, { body: "Pick at least one chat." });
  callout.flush();
  expect(env.native.announced).toEqual([]);
  callout.update({ body: "2 chats picked." });
  callout.flush();
  expect(env.native.announced).toEqual(["2 chats picked."]);
});

test("progress is the native linear bar in the accent, determinate for a number and busy for null", () => {
  useThemeKind("ios");
  const ios = draw(Progress, { value: 0.4, accessibilityLabel: "Reading" });
  expect((ios as Node).props).toMatchObject({
    accessibilityRole: "progressbar",
    accessibilityLabel: "Reading",
    accessibilityValue: { min: 0, max: 100, now: 40 },
  });
  const [bar] = nodes(ios, "ProgressView");
  expect(bar?.props.value).toBe(0.4);
  expect(modifierOf(bar!, "progressViewStyle").style).toBe("linear");
  expect(modifierOf(bar!, "tint").tint).toBe(env.theme.color.accent.fill);
  useThemeKind("android");
  const android = draw(Progress, { value: 2, accessibilityLabel: "Reading" });
  expect(nodes(android, "LinearProgress")[0]?.props).toMatchObject({
    progress: 1,
    color: env.theme.color.accent.fill,
    trackColor: env.theme.color.surface.screen.inset,
  });
  const busy = draw(Progress, { value: null, accessibilityLabel: "Starting" });
  expect((busy as Node).props.accessibilityState).toEqual({ busy: true });
  expect(nodes(busy, "LinearProgress")[0]?.props.progress).toBeUndefined();
});

test("a spinner is small beside its words or large above them, one busy element named by them", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const roles = marks(env.theme).spinner;
    const small = draw(Spinner, { label: "Reading…" }) as Node;
    const large = draw(Spinner, { label: "Reading…", size: "large" }) as Node;
    for (const tree of [small, large]) {
      expect(tree.props).toMatchObject({
        accessible: true,
        accessibilityRole: "progressbar",
        accessibilityLabel: "Reading…",
        accessibilityState: { busy: true },
      });
      expect(text(tree)).toBe("Reading…");
    }
    expect(styleOf(small).flexDirection).toBe("row");
    expect(styleOf(large).flexDirection).toBe("column");
    const host = kind === "ios" ? "SwiftHost" : "ComposeHost";
    expect(styleOf(nodes(small, host)[0]!).width).toBe(roles.small);
    expect(styleOf(nodes(large, host)[0]!).width).toBe(roles.large);
    if (kind === "ios") {
      const [spin] = nodes(large, "ProgressView");
      expect(modifierOf(spin!, "controlSize").size).toBe("large");
    } else {
      // M3 Expressive's loading indicator at both sizes, in the tone of the words beside it (T15), never the classic ring.
      expect(nodes(small, "CircularProgress")).toHaveLength(0);
      for (const tree of [small, large])
        expect(nodes(tree, "LoadingIndicator")[0]?.props.color).toBe(
          env.theme.color.text.secondary,
        );
    }
  }
});

test("step progress reads 'Step n of N' over a bar filled to the step's share, as one element", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const tree = draw(StepProgress, { step: 2, count: 4 }) as Node;
    expect(tree.props).toMatchObject({
      accessible: true,
      accessibilityLabel: "Step 2 of 4",
      accessibilityValue: { min: 1, max: 4, now: 2 },
    });
    expect(text(tree)).toBe("Step 2 of 4");
    const share =
      kind === "ios"
        ? nodes(tree, "ProgressView")[0]?.props.value
        : nodes(tree, "LinearProgress")[0]?.props.progress;
    expect(share).toBe(0.5);
  }
});

test("page dots are tabs, the shown page's in the accent, and a dot goes to its page", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const went: number[] = [];
    const tree = draw(PageDots, {
      count: 4,
      selected: 1,
      onChange: (page: number) => went.push(page),
    });
    const tabs = nodes(tree, "Pressable");
    expect(tabs.map((tab: r<Node>) => tab.props.accessibilityLabel)).toEqual([
      "Page 1 of 4",
      "Page 2 of 4",
      "Page 3 of 4",
      "Page 4 of 4",
    ]);
    expect(
      tabs.map(
        (tab: r<Node>) =>
          (tab.props.accessibilityState as { selected: boolean }).selected,
      ),
    ).toEqual([false, true, false, false]);
    const fills = tabs.map((tab: r<Node>) => {
      const [dot] = nodes(tab.props.children, "View");
      expect(styleOf(dot!).width).toBe(marks(env.theme).dot.size);
      return styleOf(dot!).backgroundColor;
    });
    expect(fills[1]).toBe(env.theme.color.accent.fill);
    expect(fills[0]).toBe(env.theme.color.text.tertiary);
    (pressable(tree, "Page 3 of 4").props.onPress as () => void)();
    expect(went).toEqual([2]);
  }
});
