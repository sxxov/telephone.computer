import { expect, test } from "bun:test";
import {
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  mount,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";

// C146: whatever the phone does not have yet is a placeholder in its own slot at its final size, never a blank hold,
// the wrong state, or words. The slots the screens fill: a native row's subtitle, value and choice mark, a pill's
// count, a card's action, a profile's subtitle and photo, a strip's photo; and the spinner inside the loader's gate.

const FormRow = await load("lists/FormRow.tsx", "FormRow");
const ChipBar = await load("controls/ChipBar.tsx", "ChipBar");
const ChoiceCard = await load("patterns/ChoiceCard.tsx", "ChoiceCard");
const ProfileHeader = await load("patterns/ProfileHeader.tsx", "ProfileHeader");
const SelectedStrip = await load("patterns/SelectedStrip.tsx", "SelectedStrip");
const Spinner = await load("feedback/Spinner.tsx", "Spinner");
const Button = await load("controls/Button.tsx", "Button");
const Avatar = await load("identity/Avatar.tsx", "Avatar");
const SignInProviders = await load(
  "patterns/SignInProviders.tsx",
  "SignInProviders",
);
const { ICONS } = (await kitModule("icons.ts")) as {
  ICONS: Record<string, { ios: string }>;
};

const noop = () => undefined;
const HOST = { ios: "SwiftRNHostView", android: "ComposeRNHostView" } as const;

function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

/** The placeholders in a tree: the views drawn in the skeleton's ink. */
function ink(tree: unknown): Node[] {
  return nodes(tree, "View").filter(
    (node: r<Node>) =>
      styleOf(node).backgroundColor === env.theme.color.skeleton.ink,
  );
}

for (const kind of ["ios", "android"] as const) {
  test(`${kind}: a native row's late subtitle is a line of ink at the subtitle's line, hosted where the words go`, () => {
    onPlatform(kind);
    const pending = draw(FormRow, {
      title: "Muted chats",
      subtitlePending: true,
    });
    if (kind === "ios") {
      expect(nodes(pending, HOST[kind])).toHaveLength(1);
      expect(ink(pending)).toHaveLength(1);
      expect(styleOf(ink(pending)[0]!).height).toBeGreaterThan(0);
    } else {
      // Android draws the bar in Compose, never as a hosted view: two rows with a hosted symbol and a hosted bar each put the
      // main thread into a requestLayout loop in the lazy list (UL-72 rounds 4 to 6, the "Pending rows" page).
      expect(nodes(pending, HOST[kind])).toHaveLength(0);
      const boxes = nodes(pending, "Box").filter((node: r<Node>) =>
        (
          (node.props.modifiers ?? []) as r<
            { $type: string; color?: unknown }[]
          >
        ).some(
          (modifier) =>
            modifier.$type === "background" &&
            modifier.color === env.theme.color.skeleton.ink,
        ),
      );
      expect(boxes).toHaveLength(1);
      const size = (
        (boxes[0]?.props.modifiers ?? []) as r<
          { $type: string; width?: number; height?: number }[]
        >
      ).find((modifier) => modifier.$type === "size");
      expect(size?.height).toBeGreaterThan(0);
      expect(size?.width).toBeGreaterThan(size?.height ?? 0);
    }
    // Its words, once they arrive, take the slot: nothing is hosted, nothing is ink.
    const known = draw(FormRow, { title: "Muted chats", subtitle: "3 muted" });
    expect(nodes(known, HOST[kind])).toHaveLength(0);
    expect(ink(known)).toHaveLength(0);
    expect(text(known)).toContain("3 muted");
    // And a subtitle already there wins over the flag.
    const both = draw(FormRow, {
      title: "Muted chats",
      subtitle: "3 muted",
      subtitlePending: true,
    });
    expect(ink(both)).toHaveLength(0);
  });

  test(`${kind}: a native row's late value is ink as wide as its characters, with the chevron kept`, () => {
    onPlatform(kind);
    const pending = draw(FormRow, {
      title: "Memories",
      trailing: { kind: "pending", chars: 2, chevron: true },
      onPress: noop,
    });
    expect(nodes(pending, HOST[kind])).toHaveLength(1);
    const [bar] = ink(pending);
    expect(bar).toBeDefined();
    const wide = draw(FormRow, {
      title: "Memories",
      trailing: { kind: "pending", chars: 6 },
    });
    // The bar is as wide as the characters it stands for: six are wider than two.
    const barWidth = (tree: unknown) => {
      const [host] = nodes(tree, HOST[kind]);
      const line = nodes(host!, "View").find(
        (node: r<Node>) => typeof styleOf(node).width === "number",
      );
      return Number(styleOf(line!).width);
    };
    expect(barWidth(wide)).toBeGreaterThan(barWidth(pending));
    if (kind === "ios")
      expect(
        nodes(pending, "SwiftImage").map(
          (node: r<Node>) => node.props.systemName,
        ),
      ).toContain(ICONS.forward!.ios);
  });

  test(`${kind}: a choice whose state is still read is a disc of ink and takes no press`, () => {
    onPlatform(kind);
    let pressed = 0;
    const pending = draw(FormRow, {
      title: "Project Falcon",
      selection: { kind: "multi", selected: false, pending: true },
      onPress: () => (pressed += 1),
    });
    expect(nodes(pending, HOST[kind])).toHaveLength(1);
    expect(ink(pending).length).toBeGreaterThan(0);
    if (kind === "ios") {
      const symbols = nodes(pending, "SwiftImage").map(
        (node: r<Node>) => node.props.systemName,
      );
      expect(symbols).not.toContain(ICONS.radioOff!.ios);
      // It takes no press, and is not dimmed for it: the row is not disabled.
      const button = nodes(pending, "SwiftButton")[0]!;
      expect(modifierOf(button, "disabled")).toMatchObject({ disabled: false });
      (button.props.onPress as () => void)();
    }
    expect(pressed).toBe(0);
  });
}

test("iOS: a pill whose count is on its way holds the count's slot as ink two digits wide; Android's native pill draws the bar (`countPending`)", () => {
  const items = [
    { key: "all", label: "All" },
    { key: "work", label: "Work", count: "pending" },
  ];
  const props = {
    items,
    selected: "all",
    onChange: noop,
    accessibilityLabel: "Spaces",
  };
  onPlatform("ios");
  const ios = draw(ChipBar, props);
  expect(nodes(ios, "SwiftRNHostView")).toHaveLength(1);
  expect(ink(ios)).toHaveLength(1);
  onPlatform("android");
  const android = draw(ChipBar, props);
  const chips = everyNode(android).filter(
    (node: r<Node>) => node.props.label === "Work",
  );
  expect(chips[0]?.props.countPending).toBe(true);
  expect(chips[0]?.props.count).toBe("");
  // A count that has arrived is the number, with no slot held.
  const known = draw(ChipBar, {
    ...props,
    items: [{ key: "work", label: "Work", count: 3 }],
  });
  expect(
    everyNode(known).find((node: r<Node>) => node.props.label === "Work")?.props
      .count,
  ).toBe("3");
});

test("a card's action that is still read is the real button at its own frame with its label a shimmering slot of ink, taking no press", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    let pressed = 0;
    const card = (actionPending: boolean) =>
      draw(ChoiceCard, {
        title: "Team",
        price: "RM 39.90 a month",
        action: { label: "Upgrade to Team", onPress: () => (pressed += 1) },
        actionPending,
      });
    const pending = card(true);
    // The label's place is hosted ink; the words are still laid out (unseen), so the frame is the settled button's.
    expect(nodes(pending, HOST[kind])).toHaveLength(1);
    expect(ink(pending)).toHaveLength(1);
    const settled = card(false);
    expect(nodes(settled, HOST[kind])).toHaveLength(0);
    expect(ink(settled)).toHaveLength(0);
    // Pressing the pending button does nothing.
    const press =
      kind === "ios"
        ? nodes(pending, "SwiftButton")[0]?.props.onPress
        : everyNode(pending).find(
            (node: r<Node>) => node.props.label === "Upgrade to Team",
          )?.props.onButtonPress;
    (press as (() => void) | undefined)?.();
    expect(pressed).toBe(0);
  }
});

test("a profile whose subtitle and photo are still read draws ink for the subtitle and the plate with no initials", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const pending = draw(ProfileHeader, {
      name: "Falcon team",
      subtitlePending: true,
      photoPending: true,
    });
    // The heading only: no member count words, no initials on the photo's plate.
    expect(text(pending)).toBe("Falcon team");
    // The subtitle's bar, and the plate in the same ink.
    expect(ink(pending).length).toBeGreaterThanOrEqual(2);
    const known = draw(ProfileHeader, {
      name: "Falcon team",
      subtitle: "12 members",
    });
    expect(text(known)).toContain("12 members");
  }
});

test("a strip's pick whose photo is still read keeps its plate bare, so its face is replaced once", () => {
  onPlatform("ios");
  const strip = (photoPending: boolean) =>
    draw(SelectedStrip, {
      items: [{ key: "ben", name: "Ben" }],
      onRemove: noop,
      usePhoto: () => ({ photoPending }),
    });
  expect(text(strip(true))).toBe("Ben");
  expect(text(strip(false))).toBe("BBen");
});

test("a spinner inside the loader's gate keeps its room and draws nothing until its wait has lasted 300 ms", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const waiting = mount(Spinner, { label: "Reading your gift…" });
    waiting.flush();
    const [root] = nodes(waiting.tree, "View");
    expect(styleOf(root!).opacity).toBe(0);
    expect(root?.props.importantForAccessibility).toBe("no-hide-descendants");
    // Its words are in the tree: its room is the room it will take.
    expect(text(waiting.tree)).toBe("Reading your gift…");
  }
});

test("a button whose state is still read is the real button with its words unseen and a shimmering label slot, taking no press", () => {
  let pressed = 0;
  const props = {
    label: "Upgrade to Team",
    onPress: () => (pressed += 1),
    pending: true,
  };
  onPlatform("ios");
  const ios = draw(Button, props);
  expect(nodes(ios, "SwiftRNHostView")).toHaveLength(1);
  expect(ink(ios)).toHaveLength(1);
  // The words are laid out in the button, clear, so its frame is the settled button's.
  expect(text(ios)).toBe("Upgrade to Team");
  (nodes(ios, "SwiftButton")[0]?.props.onPress as () => void)();
  onPlatform("android");
  const android = draw(Button, props);
  expect(nodes(android, "ComposeRNHostView")).toHaveLength(1);
  const view = everyNode(android).find(
    (node: r<Node>) => node.props.label === "Upgrade to Team",
  );
  expect(view?.props.contentColor).toBe("transparent");
  (view?.props.onButtonPress as () => void)();
  expect(pressed).toBe(0);
  // Settled, nothing is hosted or drawn as ink.
  const settled = draw(Button, { ...props, pending: false });
  expect(nodes(settled, "ComposeRNHostView")).toHaveLength(0);
  expect(ink(settled)).toHaveLength(0);
});

test("an avatar whose photo is still read is a disc of ink in the shimmer, with no initials, and a settled one is its own plate", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const waiting = draw(Avatar, {
      name: "Ben Ong",
      photoPending: true,
      size: "list",
    });
    expect(ink(waiting)).toHaveLength(1);
    expect(text(waiting)).toBe("");
    const settled = draw(Avatar, { name: "Ben Ong", size: "list" });
    expect(ink(settled)).toHaveLength(0);
    expect(text(settled)).toBe("BO");
  }
});

test("Android: a row's late value keeps its pill's box for the whole cross-fade, in one box with the value, so the title keeps its room (UL-72-STALL-2 N2)", async () => {
  onPlatform("android");
  const row = (trailing: r<Record<string, unknown>>) => ({
    title: "Memories",
    trailing,
    onPress: noop,
  });
  const mounted = mount(
    FormRow,
    row({ kind: "pending", chars: 5, chevron: true }),
  );
  // The commit that drew the pill is the one the slot remembers it from.
  mounted.flush();
  const pillWidth = () => {
    const hosts = nodes(mounted.tree, HOST.android);
    expect(hosts).toHaveLength(1);
    const line = nodes(hosts[0]!, "View").find(
      (node: r<Node>) => typeof styleOf(node).width === "number",
    );
    return Number(styleOf(line!).width);
  };
  const layers = () =>
    nodes(mounted.tree, "AnimatedVisibility").map(
      (node: r<Node>) => node.props.visible,
    );
  // The one box that holds the pill and the value: its size is the larger of the two, never a share of the row.
  const slotBox = () =>
    nodes(mounted.tree, "Box").filter(
      (node: r<Node>) =>
        node.props.children !== undefined &&
        nodes(node.props.children, "AnimatedVisibility").length ===
          nodes(mounted.tree, "AnimatedVisibility").length,
    );
  const waiting = pillWidth();
  expect(waiting).toBeGreaterThan(0);
  expect(layers()).toEqual([true]);
  mounted.update(row({ kind: "value", value: "12", chevron: true }));
  mounted.flush();
  // The arrival: the pill still whole at its own width (a pill redrawn for no characters, hosted to match its contents, took the
  // whole row and left the title one letter wide), the value composed hidden beside it in the same box.
  expect(pillWidth()).toBe(waiting);
  expect(layers()).toEqual([true, false]);
  expect(slotBox().length).toBeGreaterThan(0);
  await Bun.sleep(80);
  mounted.flush();
  // The fade: the pill fades out at the same width as the value fades in.
  expect(pillWidth()).toBe(waiting);
  expect(layers()).toEqual([false, true]);
  // Then the pill goes and the value stays in its wrapper, never mounted again; no hosted view is left to size the slot.
  await Bun.sleep(400);
  mounted.flush();
  expect(layers()).toEqual([true]);
  expect(nodes(mounted.tree, HOST.android)).toHaveLength(0);
  expect(text(mounted.tree)).toContain("12");
});

test("a sign-in that runs inserts no row above the buttons: its wait is laid over the terms line, absolute in the explainer's slot", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const shape = (signingIn: boolean, legal: boolean) =>
      draw(SignInProviders, {
        providers: { apple: true, google: true },
        signingIn,
        onChoose: noop,
        ...(legal ? { legal: { onOpen: noop } } : {}),
      }) as Node;
    const wait = (tree: r<Node>) =>
      nodes(tree, "Animated.View").find(
        (node: r<Node>) =>
          styleOf(node).position === "absolute" && text(node) === "Signing in…",
      );
    // With the terms line: the wait is over it, out of the flow, so no row is added and the buttons do not move.
    expect(wait(shape(false, true))).toBeUndefined();
    expect(wait(shape(true, true))).toBeDefined();
    expect(text(shape(true, true))).toContain("Terms of Service");
    // Without it: the line's room is held unseen, and the wait takes it.
    expect(text(shape(false, false))).toContain("Signing in…");
    expect(wait(shape(true, false))).toBeDefined();
  }
});
