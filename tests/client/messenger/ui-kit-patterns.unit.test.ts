import { expect, test } from "bun:test";
import {
  accessibilityLabelOf,
  draw,
  env,
  everyNode,
  iconNames,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { glyphOf, warmRoles } from "./ui-glyph.support";
import { folderContract, kitModule, noop } from "./ui-kit.support";

// RFC §7.8: ProfileHeader and ActionTiles, SelectableList and SelectedStrip, ChoiceCard, CodeDisplay,
// IconList and BulletList, SearchablePickerSheet (a pick asked from a native form through `pickers`
// draws in the dialog host), and the illustration parts (`Art`, a namespace of parts).
// The picker's own rules are in ui-kit-picker.unit.test.ts. With UL-24: the sign-in buttons the welcome
// and the sign-in sheet share (DC-29).
const RFC = [
  "ActionTiles",
  "BulletList",
  "ChoiceCard",
  "CodeDisplay",
  "IconList",
  "ProfileHeader",
  "SearchablePickerSheet",
  "SelectableList",
  "SelectedStrip",
  "SignInProviders",
];

const people = [
  { key: "a", name: "Aisha", badge: "whatsapp" },
  { key: "b", name: "Ben" },
];

folderContract(
  "patterns",
  RFC,
  {
    ActionTiles: {
      props: {
        actions: [{ key: "mute", label: "Mute", icon: "mute", onPress: noop }],
      },
      shows: "Mute",
      symbols: ["mute"],
    },
    BulletList: {
      props: { items: ["Unlimited Spaces"] },
      shows: "Unlimited Spaces",
    },
    ChoiceCard: {
      props: {
        title: "Yearly",
        price: "RM 99 a year",
        bullets: ["Two months free"],
        selected: true,
        onPress: noop,
      },
      shows: "RM 99 a year",
    },
    CodeDisplay: {
      props: { value: "ABCD-1234", copyLabel: "Copy code", onCopy: noop },
      shows: "ABCD-1234",
    },
    IconList: {
      props: { items: [{ icon: "lock", text: "Private by design" }] },
      shows: "Private by design",
    },
    // Draws nothing until a pick is asked (ui-kit-picker.unit.test.ts).
    ProfileHeader: {
      props: {
        name: "Aisha",
        subtitle: "WhatsApp",
        badge: "whatsapp",
        onPhotoPress: noop,
        actions: [
          { key: "search", label: "Search", icon: "search", onPress: noop },
        ],
      },
      shows: "Aisha",
      symbols: ["search"],
    },
    SearchablePickerSheet: {
      props: {
        open: true,
        onDismiss: noop,
        title: "Country",
        choices: [{ key: "MY", title: "Malaysia", value: "+60" }],
        selected: "MY",
        onChange: noop,
        search: { value: "", onChange: noop, placeholder: "Search" },
      },
      shows: "Country",
    },
    SelectableList: {
      props: {
        title: "Choose chats",
        help: "Pick the chats to share.",
        items: people,
        selected: ["a"],
        onChange: noop,
        selectAll: { label: "Select All", selected: false, onChange: noop },
        search: { value: "", onChange: noop, placeholder: "Search" },
        action: { primary: { label: "Next", onPress: noop } },
      },
      shows: "Pick the chats to share.",
    },
    SelectedStrip: {
      props: { items: people, onRemove: noop },
      shows: "Remove Ben",
    },
    SignInProviders: {
      props: {
        providers: { apple: false, google: false },
        signingIn: true,
        onChoose: noop,
      },
      shows: "Signing in…",
    },
  },
  ["Art"],
);

const patterns = await kitModule("patterns/index.ts");
const ActionTiles = patterns.ActionTiles as Component;
const ProfileHeader = patterns.ProfileHeader as Component;
const ChoiceCard = patterns.ChoiceCard as Component;
const CodeDisplay = patterns.CodeDisplay as Component;
const IconList = patterns.IconList as Component;
const BulletList = patterns.BulletList as Component;
const Art = patterns.Art as Record<string, unknown>;
const { nativeFont } = (await kitModule("theme/typeStyles.ts")) as {
  nativeFont: (style: string, platform: string) => unknown;
};

const PLATFORMS = ["ios", "android"] as const;

function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

const press = (node: r<Node>) => (node.props.onPress as () => void)();

const TILES = [
  { key: "search", label: "Search", icon: "search", onPress: noop },
  { key: "mute", label: "Mute", icon: "mute", onPress: noop },
  { key: "open", label: "Open in app", icon: "openInApp", onPress: noop },
];

test("iOS draws the tiles as glass buttons with the card's corners in one host and one glass container, each an equal share of the row", () => {
  onPlatform("ios");
  const tree = draw(ActionTiles, { actions: TILES });
  expect(nodes(tree, "SwiftHost")).toHaveLength(1);
  expect(nodes(tree, "GlassEffectContainer")).toHaveLength(1);
  const buttons = nodes(tree, "SwiftButton");
  expect(buttons).toHaveLength(3);
  for (const button of buttons) {
    expect(modifierOf(button, "buttonStyle").style).toBe("glass");
    expect(modifierOf(button, "buttonBorderShape")).toMatchObject({
      shape: "roundedRectangle",
      extra: env.theme.radius.card,
    });
  }
  for (const stack of nodes(tree, "VStack"))
    expect(modifierOf(stack, "frame").maxWidth).toBe(Infinity);
});

test("every tile centres its glyph in one fixed box, so the labels share a baseline (AD0-94), and a label of words wraps to a second line instead of being cut (AD0-105)", () => {
  onPlatform("ios");
  const ios = draw(ActionTiles, { actions: TILES });
  const box = glyphOf("iconButton").box;
  for (const image of nodes(ios, "SwiftImage"))
    expect(modifierOf(image, "frame")).toMatchObject({
      width: box,
      height: box,
    });
  // Words wrap to two lines; a single word keeps one and never breaks inside.
  expect(
    nodes(ios, "SwiftText").map(
      (label) => modifierOf(label, "lineLimit").limit,
    ),
  ).toEqual([1, 1, 2]);
  for (const label of nodes(ios, "SwiftText"))
    expect(modifierOf(label, "multilineTextAlignment").alignment).toBe(
      "center",
    );
  // The row is as tall as its tallest tile, which every tile fills.
  expect(modifierOf(nodes(ios, "HStack")[0]!, "fixedSize")).toMatchObject({
    vertical: true,
  });
  onPlatform("android");
  for (const label of nodes(
    draw(ActionTiles, { actions: TILES }),
    "ComposeText",
  ))
    expect(label.props.maxLines).toBe(2);
  onPlatform("ios");
});

test("each tile's glyph is at the icon button role and its label in the normal supporting size, never a 12 sp caption (R3-37, R3-38)", async () => {
  onPlatform("ios");
  const ios = draw(ActionTiles, { actions: TILES });
  for (const image of nodes(ios, "SwiftImage"))
    expect(modifierOf(image, "font").size).toBe(glyphOf("iconButton").box);
  for (const label of nodes(ios, "SwiftText"))
    expect(modifierOf(label, "font")).toMatchObject(
      nativeFont("supporting", "ios") as Record<string, unknown>,
    );
  onPlatform("android");
  await warmRoles(
    ["search", "mute", "openInApp"],
    env.theme.color.text.primary,
  );
  const android = draw(ActionTiles, { actions: TILES });
  expect(nodes(android, "ComposeIcon")).toHaveLength(3);
  for (const icon of nodes(android, "ComposeIcon"))
    expect(icon.props.size).toBe(glyphOf("iconButton").box);
  for (const label of nodes(android, "ComposeText"))
    expect(label.props.style).toMatchObject(
      nativeFont("supporting", "android") as Record<string, unknown>,
    );
  onPlatform("ios");
});

test("Android draws the tiles as tonal buttons with the card's corners, each taking an equal weight of one full-width row", () => {
  onPlatform("android");
  const tree = draw(ActionTiles, { actions: TILES });
  const row = nodes(tree, "Row")[0];
  expect(row === undefined ? [] : modifiersOf(row)).toContainEqual({
    $type: "fillMaxWidth",
  });
  const tiles = nodes(tree, "FilledTonalButton");
  expect(tiles).toHaveLength(3);
  for (const tile of tiles) {
    expect(modifierOf(tile, "weight").weight).toBe(1);
    expect(tile.props.shape).toMatchObject({ shape: "roundedCorner" });
  }
  onPlatform("ios");
});

test("a tile presses its action, a destructive one is red and a disabled one takes no press, on both platforms", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const pressed: string[] = [];
    const tree = draw(ActionTiles, {
      actions: [
        { ...TILES[0], onPress: () => pressed.push("search") },
        {
          key: "exit",
          label: "Exit",
          icon: "exit",
          tone: "destructive",
          onPress: () => pressed.push("exit"),
        },
        {
          key: "invite",
          label: "Invite",
          icon: "invite",
          disabled: true,
          onPress: () => pressed.push("invite"),
        },
      ],
    });
    press(pressable(tree, "Search"));
    press(pressable(tree, "Exit"));
    expect(pressed).toEqual(["search", "exit"]);
    if (kind === "ios") {
      const [, exit, invite] = nodes(tree, "SwiftButton");
      expect(exit?.props.role).toBe("destructive");
      expect(
        invite === undefined ? null : modifierOf(invite, "disabled").disabled,
      ).toBe(true);
    } else {
      const [, exit, invite] = nodes(tree, "FilledTonalButton");
      // Tonal in the one quiet grey of fields and chips (AD0-2), red when it loses something.
      expect(exit?.props.colors).toEqual({
        containerColor: env.theme.color.surface.screen.inset,
        contentColor: env.theme.color.status.destructive,
      });
      expect(invite?.props.enabled).toBe(false);
    }
  }
  onPlatform("ios");
});

test("a group's profile photo takes the group's shape on Android and stays a circle on iOS; a person's is a circle on both", () => {
  const paths = (props: r<Record<string, unknown>>) =>
    nodes(draw(ProfileHeader, { name: "Tan family", ...props }), "Path").length;
  onPlatform("android");
  expect(paths({ kind: "group" })).toBeGreaterThan(paths({ kind: "person" }));
  expect(paths({})).toBe(paths({ kind: "person" }));
  onPlatform("ios");
  expect(paths({ kind: "group" })).toBe(paths({ kind: "person" }));
});

test("a profile header is the photo at the header size, the name as a heading, the subtitle, then its tiles under them", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const host = kind === "ios" ? "SwiftHost" : "ComposeHost";
    const changed: string[] = [];
    const tree = draw(ProfileHeader, {
      name: "Tan family",
      subtitle: "6 members",
      badge: "whatsapp",
      onPhotoPress: () => changed.push("photo"),
      actions: TILES,
    });
    const header = env.theme.size.avatar.header;
    expect(
      everyNode(tree).some((node: r<Node>) => styleOf(node).width === header),
    ).toBe(true);
    const all = everyNode(tree);
    const name = all.findIndex(
      (node: r<Node>) => node.type === "Text" && text(node) === "Tan family",
    );
    expect(all[name]?.props.accessibilityRole).toBe("header");
    expect(text(tree)).toContain("6 members");
    expect(
      all.findIndex((node: r<Node>) => node.type === host),
    ).toBeGreaterThan(name);
    press(pressable(tree, "Change photo, Tan family"));
    expect(changed).toEqual(["photo"]);
    expect(nodes(draw(ProfileHeader, { name: "Work" }), host)).toEqual([]);
  }
  onPlatform("ios");
});

/** The card's own fill: the view with the card's corners. */
function cardOf(tree: unknown): Record<string, unknown> {
  const card = everyNode(tree).find(
    (node: r<Node>) =>
      node.type === "View" &&
      styleOf(node).borderRadius === env.theme.radius.card,
  );
  return card === undefined ? {} : styleOf(card);
}

test("a choice card is one radio to a screen reader, with its radio mark; the chosen card takes the chosen fill, never a ring (AD0-80)", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const pressed: string[] = [];
    const card = (selected: boolean) =>
      draw(ChoiceCard, {
        title: "Space",
        icon: "space",
        price: "RM 19.90 a month",
        bullets: ["Up to 10 members", "Shared memories"],
        selected,
        onPress: () => pressed.push("space"),
      });
    const chosen = card(true);
    const radio = pressable(chosen, "Space, RM 19.90 a month");
    expect(radio.props.accessibilityRole).toBe("radio");
    expect(radio.props.accessibilityState).toMatchObject({ checked: true });
    expect(iconNames(chosen)).toContain("radioOn");
    expect(iconNames(card(false))).toContain("radioOff");
    expect(cardOf(chosen).backgroundColor).toBe(env.theme.color.state.selected);
    expect(cardOf(card(false)).backgroundColor).toBe(
      env.theme.color.surface.screen.raised,
    );
    // No view behind the card shows round its edge.
    expect(
      everyNode(chosen).filter(
        (node: r<Node>) =>
          styleOf(node).backgroundColor === env.theme.color.accent.fill,
      ),
    ).toEqual([]);
    expect(text(chosen)).toContain("Up to 10 members");
    press(radio);
    expect(pressed).toEqual(["space"]);
  }
  onPlatform("ios");
});

test("a summary card has no radio and no ring, one element to a screen reader; with an action of its own its button is reached on its own", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const summary = draw(ChoiceCard, {
      title: "Team",
      icon: "people",
      price: "$200.00 / month",
      bullets: ["Up to 10 members"],
    });
    expect(iconNames(summary)).not.toContain("radioOn");
    expect(iconNames(summary)).not.toContain("radioOff");
    expect(nodes(summary, "Pressable")).toHaveLength(0);
    expect(
      everyNode(summary).find(
        (node: r<Node>) =>
          node.props.accessibilityLabel === "Team, $200.00 / month",
      )?.props.accessible,
    ).toBe(true);
    const pressed: string[] = [];
    const upgrade = draw(ChoiceCard, {
      title: "Company",
      price: "$999.99 / month",
      action: {
        label: "Upgrade to Company",
        onPress: () => pressed.push("up"),
      },
    });
    press(pressable(upgrade, "Upgrade to Company"));
    expect(pressed).toEqual(["up"]);
  }
  onPlatform("ios");
});

test("name, price and features read in that order: the name strong, the price after it, the features under them", () => {
  onPlatform("ios");
  const tree = draw(ChoiceCard, {
    title: "Space",
    price: "RM 19.90 a month",
    bullets: ["Up to 10 members"],
    selected: false,
    onPress: noop,
  });
  const words = text(tree);
  expect(words.indexOf("Space")).toBeLessThan(words.indexOf("RM 19.90"));
  expect(words.indexOf("RM 19.90")).toBeLessThan(words.indexOf("Up to 10"));
  const name = nodes(tree, "Text").find(
    (node: r<Node>) => text(node) === "Space",
  );
  expect(name === undefined ? null : styleOf(name).fontWeight).toBe(
    env.theme.textStyle.rowTitle.strong,
  );
});

test("the code is spelled to a screen reader, centred between the copy button and an equal space, with its countdown", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const tree = draw(CodeDisplay, {
      value: "K7Q2-9XMB",
      copyLabel: "Copy code",
      expiresAt: Date.now() + 161_000,
    });
    expect(
      everyNode(tree).some(
        (node: r<Node>) => accessibilityLabelOf(node) === "K 7 Q 2, 9 X M B",
      ),
    ).toBe(true);
    expect(
      everyNode(tree).some(
        (node: r<Node>) => styleOf(node).width === env.theme.size.hit,
      ),
    ).toBe(true);
    expect(text(tree)).toMatch(/Expires in 2:4[01]/);
    const expired = draw(CodeDisplay, {
      value: "K7Q2-9XMB",
      copyLabel: "Copy code",
      expiresAt: Date.now() - 1,
    });
    expect(text(expired)).toContain("Code expired");
    expect(
      text(draw(CodeDisplay, { value: "ABCD", copyLabel: "Copy code" })),
    ).not.toContain("Expires");
  }
  onPlatform("ios");
});

/** Lets the copy's promise and what follows it settle. */
async function settle() {
  for (let turn = 0; turn < 3; turn++) await Promise.resolve();
}

test("copy puts the code on the clipboard, then the glyph turns to a check and says Copied, until the code changes", async () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    // Android's icon button shows once its symbol is drawn (at the bar's 24 dp).
    await warmRoles(["copy", "check"], env.theme.color.text.primary);
    env.native.copied.length = 0;
    const copies: string[] = [];
    const props = {
      value: "K7Q2-9XMB",
      copyLabel: "Copy code",
      onCopy: () => copies.push("copied"),
    };
    const shown = mount(CodeDisplay, props);
    press(pressable(shown.tree, "Copy code"));
    await settle();
    shown.flush();
    expect(env.native.copied).toEqual(["K7Q2-9XMB"]);
    expect(copies).toEqual(["copied"]);
    expect(pressable(shown.tree, "Copied")).toBeDefined();
    shown.update({ ...props, value: "AB12-CD34" });
    shown.flush();
    expect(pressable(shown.tree, "Copy code")).toBeDefined();
  }
  onPlatform("ios");
});

test("a copy the system refuses is not said to be copied", async () => {
  onPlatform("ios");
  env.native.copy = () => Promise.resolve(false);
  const copies: string[] = [];
  const shown = mount(CodeDisplay, {
    value: "K7Q2-9XMB",
    copyLabel: "Copy code",
    onCopy: () => copies.push("copied"),
  });
  press(pressable(shown.tree, "Copy code"));
  await settle();
  shown.flush();
  env.native.copy = () => Promise.resolve(true);
  expect(copies).toEqual([]);
  expect(pressable(shown.tree, "Copy code")).toBeDefined();
});

test("each point of an icon list or a bullet list is one element to a screen reader, its glyph decoration", () => {
  const labels = (tree: unknown) =>
    everyNode(tree)
      .filter((node: r<Node>) => node.props.accessible === true)
      .map((node: r<Node>) => accessibilityLabelOf(node));
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const icons = draw(IconList, {
      items: [
        { icon: "lock", text: "Private" },
        { icon: "chats", text: "Your chats", detail: "Only the ones you pick" },
      ],
    });
    expect(labels(icons)).toEqual([
      "Private",
      "Your chats, Only the ones you pick",
    ]);
    const bullets = draw(BulletList, { items: ["One", "Two"] });
    expect(labels(bullets)).toEqual(["One", "Two"]);
    expect(iconNames(bullets)).toEqual(["check", "check"]);
  }
  onPlatform("ios");
});

test("an icon list of a page's point draws each glyph as a hero in its platform's hero shape (R3-40, AD0-34), the words unchanged", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const items = [
      { icon: "people", text: "Share memories" },
      { icon: "lock", text: "Only memories are kept" },
    ];
    const hero = draw(IconList, { items, size: "hero" });
    const row = draw(IconList, { items });
    // The cookie on Android; the hero's circle on iOS.
    const shapes = (tree: unknown) =>
      kind === "android"
        ? nodes(tree, "Path").length
        : everyNode(tree).filter(
            (node: r<Node>) =>
              styleOf(node).width === env.theme.size.tile.hero &&
              styleOf(node).borderRadius === env.theme.radius.control,
          ).length;
    expect(shapes(hero)).toBe(2);
    expect(shapes(row)).toBe(0);
    // The row's glyph stands on a zero-width strut one line tall (AD0-95), which says nothing.
    expect(text(hero)).toBe(text(row).replaceAll("\u200B", ""));
    expect(iconNames(hero)).toEqual(["people", "lock"]);
  }
  onPlatform("ios");
});

test("the illustration parts keep ArtParts' names, with the people, messages, phone screen and glyph the first run's pictures add, and draw the frame at the design's shape, scaled to the width", () => {
  expect(Object.keys(Art).sort()).toEqual(
    [
      "AppLogo",
      "ArtFrame",
      "Bar",
      "Bubble",
      "Column",
      "Disc",
      "Glyph",
      "InlineDisc",
      "Message",
      "Orbit",
      "Panel",
      "People",
      "Person",
      "Rings",
      "Row",
      "Screen",
      "useArtScale",
    ].sort(),
  );
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const frame = draw(Art.ArtFrame as Component, { children: null });
    const box = styleOf(frame as Node);
    expect(Number(box.width) / Number(box.height)).toBeCloseTo(350 / 280);
  }
  onPlatform("ios");
});

test("a Space's header has the Space's icon in the photo's place, with its (+) when it can be changed, then its name, members and actions (AD0-113)", () => {
  for (const kind of PLATFORMS) {
    onPlatform(kind);
    const changed: string[] = [];
    const tree = draw(ProfileHeader, {
      name: "Family",
      subtitle: "4 members",
      spaceLook: { icon: "home", tone: 0 },
      onPhotoPress: () => changed.push("icon"),
      actions: TILES,
    });
    expect(iconNames(tree)).toContain("home");
    expect(text(tree)).toContain("Family");
    expect(text(tree)).toContain("4 members");
    (pressable(tree, "Change icon, Family").props.onPress as () => void)();
    expect(changed).toEqual(["icon"]);
  }
  onPlatform("ios");
});
