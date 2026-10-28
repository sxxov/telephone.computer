import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import { drawsFlatFill, glassOf } from "./ui-kit.support";
import { warmRoles } from "./ui-glyph.support";

// The native row renderer's contract (ui-library.md §5.4, §7.3, §9.4):
// `FormRow` draws the shared row content as a SwiftUI row on iOS and a
// Material 3 ListItem on Android, with the platform's own controls for each
// slot and the choice per §0 R-5; `FormSection` and the form's page keep the
// surface ladder in pure greys (§0 R-1, R-2); `PagedSection` reads a page at
// a time. Rules, not looks.

const FormRow = await load("lists/FormRow.tsx", "FormRow");
const FormSection = await load("lists/FormSection.tsx", "FormSection");
const FormBlock = await load("lists/FormBlock.tsx", "FormBlock");
const Callout = await load("feedback/Callout.tsx", "Callout");
const PagedSection = await load("lists/PagedSection.tsx", "PagedSection");
const FormScreen = await load("screens/form/NativeForm.tsx", "FormScreen");
const { ICONS } =
  await import("../../../packages/client/messenger/src/ui/icons");

const noop = () => undefined;

function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

/** The SF Symbols a SwiftUI row draws, in order. */
function swiftSymbols(tree: unknown): unknown[] {
  return nodes(tree, "SwiftImage").map(
    (node: r<Node>) => node.props.systemName,
  );
}

test("iOS: a pressable row is a plain SwiftUI button over its content, on the group's raised pure grey (R-1, R-2)", () => {
  onPlatform("ios");
  let pressed = 0;
  const tree = draw(FormRow, {
    title: "Account",
    subtitle: "aisha@example.com",
    leading: { kind: "icon", icon: "person" },
    trailing: { kind: "chevron" },
    onPress: () => (pressed += 1),
  });
  const button = nodes(tree, "SwiftButton")[0]!;
  expect(modifierOf(button, "buttonStyle")).toMatchObject({ style: "plain" });
  expect(modifierOf(button, "listRowBackground")).toMatchObject({
    color: env.theme.color.surface.screen.raised,
  });
  expect(modifierOf(button, "accessibilityLabel")).toMatchObject({
    label: "Account, aisha@example.com",
  });
  (button.props.onPress as () => void)();
  expect(pressed).toBe(1);
  expect(swiftSymbols(tree)).toEqual([ICONS.person.ios, ICONS.forward.ios]);
  expect(text(tree)).toContain("aisha@example.com");
});

test("iOS §0 R-5: a single choice leads with the SF Symbol radio, a multiple one with the round check, and a chosen row is selected for VoiceOver", () => {
  onPlatform("ios");
  const marks = (kind: "single" | "multi", selected: boolean) =>
    draw(FormRow, {
      title: "Monthly",
      selection: { kind, selected },
      trailing: { kind: "value", value: "RM 9" },
      onPress: noop,
    });
  expect(swiftSymbols(marks("single", true))).toEqual([ICONS.radioOn.ios]);
  expect(swiftSymbols(marks("single", false))).toEqual([ICONS.radioOff.ios]);
  expect(swiftSymbols(marks("multi", true))).toEqual([ICONS.checkCircle.ios]);
  expect(swiftSymbols(marks("multi", false))).toEqual([ICONS.radioOff.ios]);
  const chosen = nodes(marks("single", true), "SwiftButton")[0]!;
  expect(modifierOf(chosen, "accessibilityAddTraits")).toMatchObject({
    traits: ["isSelected"],
  });
  expect(
    modifiersOf(nodes(marks("single", false), "SwiftButton")[0]!).some(
      (m) => m.$type === "accessibilityAddTraits",
    ),
  ).toBe(false);
});

test("iOS: a switch row is SwiftUI's Toggle in the system colour; a count is the list's badge; a button is Liquid Glass (R-3); busy shows a spinner", () => {
  onPlatform("ios");
  const changes: boolean[] = [];
  const toggle = nodes(
    draw(FormRow, {
      title: "Notifications",
      trailing: {
        kind: "switch",
        value: true,
        onChange: (on: boolean) => changes.push(on),
      },
    }),
    "Toggle",
  )[0]!;
  expect(toggle.props.isOn).toBe(true);
  (toggle.props.onIsOnChange as (on: boolean) => void)(false);
  expect(changes).toEqual([false]);
  expect(modifiersOf(toggle).some((m) => m.$type === "tint")).toBe(false);
  const counted = draw(FormRow, {
    title: "Requests",
    trailing: { kind: "badge", count: 3 },
  });
  expect(
    modifierOf(
      nodes(counted, "HStack").find((node) =>
        modifiersOf(node).some((m) => m.$type === "badge"),
      )!,
      "badge",
    ),
  ).toMatchObject({ value: "3" });
  const revoke = draw(FormRow, {
    title: "Pixel 8",
    trailing: {
      kind: "button",
      label: "Revoke",
      tone: "destructive",
      onPress: noop,
    },
  });
  // The kit's small button (UL-11) in a row: a flat tonal fill with no glass, rim or shadow (C145, T6), red for a loss.
  const button = nodes(revoke, "SwiftButton").find((node) =>
    text(node).includes("Revoke"),
  )!;
  expect(glassOf(button)).toBeUndefined();
  expect(drawsFlatFill(button)).toBe(true);
  expect(button.props.role).toBe("destructive");
  expect(
    nodes(draw(FormRow, { title: "Exporting", busy: true }), "ProgressView")
      .length,
  ).toBe(1);
});

test("iOS: a row's swipe actions are the system's from the trailing edge, the destructive one first; Android lists have none", () => {
  useThemeKind("ios");
  const pressed: string[] = [];
  const row = draw(FormRow, {
    title: "Ada",
    onPress: noop,
    swipe: [
      { label: "Mute", onPress: () => pressed.push("mute") },
      {
        label: "Remove",
        tone: "destructive",
        onPress: () => pressed.push("remove"),
      },
    ],
  });
  const [actions] = nodes(row, "SwipeActions.Actions");
  expect(actions?.props.edge).toBe("trailing");
  const buttons = nodes(actions, "SwiftButton");
  expect(buttons.map((button) => button.props.label)).toEqual([
    "Remove",
    "Mute",
  ]);
  expect(buttons[0]?.props.role).toBe("destructive");
  (buttons[0]?.props.onPress as () => void)();
  expect(pressed).toEqual(["remove"]);
  expect(nodes(draw(FormRow, { title: "Ada" }), "SwipeActions")).toHaveLength(
    0,
  );
  useThemeKind("android");
  expect(
    nodes(
      draw(FormRow, {
        title: "Ada",
        swipe: [{ label: "Remove", onPress: noop }],
      }),
      "SwipeActions",
    ),
  ).toHaveLength(0);
  useThemeKind("ios");
});

test("Android: a row is Material's ListItem on its segment; a press is a click and says its words", async () => {
  onPlatform("android");
  await warmRoles(["forward"], env.theme.color.text.secondary);
  let pressed = 0;
  const tree = draw(FormRow, {
    title: "Account",
    subtitle: "aisha@example.com",
    trailing: { kind: "chevron" },
    onPress: () => (pressed += 1),
  });
  const item = nodes(tree, "ListItem")[0]!;
  expect(item.props.colors).toMatchObject({ containerColor: "transparent" });
  const click = modifierOf(item, "clickable") as unknown as {
    eventListener: () => void;
  };
  click.eventListener();
  expect(pressed).toBe(1);
  expect(modifierOf(item, "semantics")).toMatchObject({
    contentDescription: "Account, aisha@example.com",
  });
  expect(nodes(tree, "ComposeIcon").length).toBe(1);
});

test("Android §0 R-5, R-12: a single choice leads with Material's RadioButton and a multiple one leads with its Checkbox (AD0-59); the row is the control", () => {
  onPlatform("android");
  const choice = (kind: "single" | "multi") =>
    draw(FormRow, {
      title: "Monthly",
      selection: { kind, selected: true },
      onPress: noop,
    });
  const single = choice("single");
  const leading = nodes(single, "ListItem.LeadingContent")[0]!;
  expect(nodes(leading, "RadioButton")[0]!.props.selected).toBe(true);
  expect(modifierOf(nodes(single, "ListItem")[0]!, "selectable")).toMatchObject(
    { selected: true, role: "radioButton" },
  );
  const multi = choice("multi");
  const lead = nodes(multi, "ListItem.LeadingContent")[0]!;
  expect(nodes(lead, "Checkbox")[0]!.props.value).toBe(true);
  expect(nodes(multi, "ListItem.TrailingContent")).toHaveLength(0);
  expect(modifierOf(nodes(multi, "ListItem")[0]!, "selectable")).toMatchObject({
    role: "checkbox",
  });
  expect(nodes(multi, "RadioButton").length).toBe(0);
});

test("Android: a switch row toggles from anywhere on it, a button is the kit's small tonal button, busy shows the spinner, and an off row takes no press", () => {
  onPlatform("android");
  const changes: boolean[] = [];
  const switched = draw(FormRow, {
    title: "Notifications",
    trailing: {
      kind: "switch",
      value: false,
      onChange: (on: boolean) => changes.push(on),
    },
  });
  const toggle = modifierOf(
    nodes(switched, "ListItem")[0]!,
    "toggleable",
  ) as unknown as { eventListener: () => void; role: string };
  expect(toggle.role).toBe("switch");
  toggle.eventListener();
  expect(changes).toEqual([true]);
  expect(nodes(switched, "ComposeSwitch")[0]!.props.value).toBe(false);
  const revoke = draw(FormRow, {
    title: "Pixel 8",
    trailing: {
      kind: "button",
      label: "Revoke",
      tone: "destructive",
      onPress: noop,
    },
  });
  // The kit's small button (UL-11): M3 Expressive's tonal button.
  expect(nodes(revoke, "ButtonView")[0]!.props.label).toBe("Revoke");
  // Busy is M3 Expressive's loading indicator in a room of its own, not yet shown: the loader's rule holds it back 300 ms.
  const busy = draw(FormRow, { title: "Exporting", busy: true });
  expect(nodes(busy, "LoadingIndicator")).toHaveLength(1);
  expect(nodes(busy, "CircularProgress")).toHaveLength(0);
  expect(nodes(busy, "AnimatedVisibility")[0]?.props.visible).toBe(false);
  const off = nodes(
    draw(FormRow, { title: "Sign out", disabled: true, onPress: noop }),
    "ListItem",
  )[0]!;
  expect(modifiersOf(off).some((m) => m.$type === "clickable")).toBe(false);
});

test("the leading avatar, tile and logo are hosted on both platforms; an Android symbol sits in its row tile", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    for (const leading of [
      { kind: "avatar", name: "Ben" },
      { kind: "tile", icon: "invite" },
      { kind: "logo", network: "instagram" },
    ]) {
      const tree = draw(FormRow, { title: "Row", leading });
      expect({
        kind,
        leading: leading.kind,
        hosted: nodes(
          tree,
          kind === "ios" ? "SwiftRNHostView" : "ComposeRNHostView",
        ).length,
      }).toEqual({
        kind,
        leading: leading.kind,
        hosted: 1,
      });
    }
  }
  onPlatform("android");
  expect(
    nodes(
      draw(FormRow, { title: "Bell", leading: { kind: "icon", icon: "bell" } }),
      "ComposeRNHostView",
    ).length,
  ).toBe(1);
  onPlatform("ios");
});

test("R-1, R-2: the iOS form paints the ladder's page under its sections, which give their rows the raised pure grey; a modal form takes the modal pair", () => {
  onPlatform("ios");
  for (const [level, ladder] of [
    [undefined, env.theme.color.surface.screen],
    ["modal", env.theme.color.surface.modal],
  ] as const) {
    const tree = draw(FormScreen, {
      ...(level === undefined ? {} : { level }),
      children: createElement(FormSection, {
        title: "Devices",
        children: createElement(FormRow, { title: "iPhone" }),
      }),
    });
    const form = nodes(tree, "Form")[0]!;
    expect(modifierOf(form, "scrollContentBackground")).toMatchObject({
      visibility: "hidden",
    });
    expect(modifierOf(form, "background")).toMatchObject({
      style: ladder.base,
    });
    const section = nodes(tree, "Section")[0]!;
    expect(modifierOf(section, "listRowBackground")).toMatchObject({
      color: ladder.raised,
    });
    expect(modifierOf(section, "headerProminence")).toMatchObject({
      prominence: "increased",
    });
  }
});

test("Android: a grouped form's page is the ladder's base and the section's segments are raised on it", () => {
  onPlatform("android");
  const tree = draw(FormScreen, {
    grouped: true,
    children: createElement(FormSection, {
      title: "Devices",
      children: [createElement(FormRow, { key: "a", title: "Pixel" })],
    }),
  });
  expect(modifierOf(nodes(tree, "LazyColumn")[0]!, "background")).toMatchObject(
    { color: env.theme.color.surface.screen.base },
  );
  const segment = nodes(tree, "Column").find((node) =>
    modifiersOf(node).some((m) => m.$type === "background"),
  )!;
  expect(modifierOf(segment, "background")).toMatchObject({
    color: env.theme.color.surface.screen.raised,
  });
  onPlatform("ios");
});

type Read = {
  items: readonly { id: string; name: string }[];
  state: "pending" | "failed" | "empty" | "ready";
  failed: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  retry: () => void;
};

function read(overrides: r<Partial<Read>>): Read {
  return {
    items: [],
    state: "ready",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: noop,
    retry: noop,
    ...overrides,
  };
}

const MEMBERS = [
  { id: "a", name: "Aisha" },
  { id: "b", name: "Ben" },
];

function paged(kind: "ios" | "android", overrides: r<Partial<Read>>) {
  onPlatform(kind);
  return draw(PagedSection, {
    title: "Members",
    read: read(overrides),
    row: (item: r<{ id: string; name: string }>) => ({
      key: item.id,
      title: item.name,
    }),
    noun: "members",
    empty: "No members yet",
  });
}

test("PagedSection says what the read is doing in its own row: reading, could not read with Try again, or empty", () => {
  for (const kind of ["ios", "android"] as const) {
    expect(text(paged(kind, { state: "pending" }))).toContain(
      "Reading members…",
    );
    let retried = 0;
    const failed = paged(kind, {
      state: "failed",
      failed: true,
      retry: () => (retried += 1),
    });
    expect(text(failed)).toContain("Could not read members.");
    const again =
      kind === "ios"
        ? nodes(failed, "SwiftButton").find((node) =>
            text(node).includes("Try again"),
          )!
        : nodes(failed, "ButtonView").find(
            (node) => node.props.label === "Try again",
          )!;
    (again.props[kind === "ios" ? "onPress" : "onButtonPress"] as () => void)();
    expect(retried).toBe(1);
    expect(text(paged(kind, { state: "empty" }))).toContain("No members yet");
    const later = paged(kind, { items: MEMBERS, failed: true, hasMore: true });
    expect(text(later)).toContain("Aisha");
    expect(text(later)).toContain("Could not read members.");
  }
  onPlatform("ios");
});

test("PagedSection reads on as the last row appears on iOS, and from a Show more row on Android", () => {
  let more = 0;
  const loadMore = () => (more += 1);
  const ios = paged("ios", { items: MEMBERS, hasMore: true, loadMore });
  const appear = everyNode(ios)
    .flatMap((node) => modifiersOf(node))
    .filter((m) => m.$type === "onAppear");
  expect(appear.length).toBe(1);
  (appear[0] as unknown as { eventListener: () => void }).eventListener();
  expect(more).toBe(1);
  expect(text(ios)).not.toContain("Show more");
  expect(
    text(paged("ios", { items: MEMBERS, hasMore: true, loadingMore: true })),
  ).toContain("Reading members…");
  const android = paged("android", { items: MEMBERS, hasMore: true, loadMore });
  expect(text(android)).toContain("Show more members");
  const showMore = nodes(android, "ListItem").find((node) =>
    text(node).includes("Show more members"),
  )!;
  (
    modifierOf(showMore, "clickable") as unknown as {
      eventListener: () => void;
    }
  ).eventListener();
  expect(more).toBe(2);
  expect(
    everyNode(android)
      .flatMap((node) => modifiersOf(node))
      .some((m) => m.$type === "onAppear"),
  ).toBe(false);
  expect(
    text(paged("android", { items: MEMBERS, hasMore: false })),
  ).not.toContain("Show more");
  onPlatform("ios");
});

test("PagedSection: rows a feature's component draws read on too, and rows after the read follow its status", () => {
  let more = 0;
  // A row that is a component of its own, as a Space's row that reads its member count.
  const Own = (props: r<{ name: string }>) =>
    createElement(FormRow, { title: props.name });
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const tree = draw(PagedSection, {
      title: "Spaces",
      read: read({
        items: MEMBERS,
        hasMore: true,
        loadMore: () => (more += 1),
      }),
      item: (item: r<{ id: string; name: string }>) =>
        createElement(Own, { key: item.id, name: item.name }),
      noun: "Spaces",
      empty: "No Spaces yet",
      after: createElement(FormRow, { title: "New Space", onPress: noop }),
    });
    const words = text(tree);
    expect(words.indexOf("Ben")).toBeLessThan(words.indexOf("New Space"));
    const appear = everyNode(tree)
      .flatMap((node) => modifiersOf(node))
      .filter((m) => m.$type === "onAppear");
    expect(appear.length).toBe(kind === "ios" ? 1 : 0);
    if (kind === "ios")
      (appear[0] as unknown as { eventListener: () => void }).eventListener();
    else
      expect(words.indexOf("Show more Spaces")).toBeLessThan(
        words.indexOf("New Space"),
      );
  }
  expect(more).toBe(1);
  onPlatform("ios");
});

test("a value row that opens a page shows its value, then the chevron, on both platforms", async () => {
  onPlatform("ios");
  const ios = draw(FormRow, {
    title: "View memories",
    trailing: { kind: "value", value: "12", chevron: true },
    onPress: noop,
  });
  expect(text(ios)).toContain("12");
  expect(swiftSymbols(ios)).toContain(ICONS.forward.ios);
  expect(
    swiftSymbols(
      draw(FormRow, {
        title: "Quiet hours",
        trailing: { kind: "value", value: "22:00" },
      }),
    ),
  ).not.toContain(ICONS.forward.ios);
  onPlatform("android");
  await warmRoles(["forward"], env.theme.color.text.secondary);
  const android = draw(FormRow, {
    title: "View memories",
    trailing: { kind: "value", value: "12", chevron: true },
    onPress: noop,
  });
  expect(text(android)).toContain("12");
  expect(nodes(android, "ComposeIcon").length).toBe(1);
  onPlatform("ios");
});

test("FormSection with fields draws each field as a segment of its card on Android, as a row is (AD0-71), and the same Section on iOS", () => {
  onPlatform("android");
  const field = createElement("View", { key: "a", testID: "field" });
  const segments = (fields: boolean) =>
    nodes(
      draw(FormSection, { title: "Contact", fields, children: [field] }),
      "Column",
    ).filter((node) => modifiersOf(node).some((m) => m.$type === "background"));
  expect(segments(false).length).toBe(1);
  expect(segments(true).length).toBe(1);
  onPlatform("ios");
  expect(
    nodes(
      draw(FormSection, { title: "Contact", fields: true, children: [field] }),
      "Section",
    ).length,
  ).toBe(1);
});

/** A callout's button, pressed: SwiftUI's on iOS, Compose's on Android. */
function pressCallout(tree: unknown, label: string) {
  const ios = nodes(tree, "SwiftButton").find((node) =>
    modifiersOf(node).some(
      (m) => m.$type === "accessibilityLabel" && m.label === label,
    ),
  );
  if (ios !== undefined) return (ios.props.onPress as () => void)();
  const android = nodes(tree, "ButtonView").find(
    (node) => node.props.label === label,
  )!;
  (android.props.onButtonPress as () => void)();
}

test("a callout about a group is a FormBlock after it (R-10): it says its words and runs its action, and stands alone between groups", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    let upgraded = 0;
    const tree = draw(
      () =>
        createElement("View", {
          children: [
            createElement(FormSection, {
              key: "members",
              title: "Members",
              children: [createElement(FormRow, { key: "a", title: "Aisha" })],
            }),
            createElement(FormBlock, {
              key: "callout",
              children: createElement(Callout, {
                tone: "destructive",
                body: "This Space has used all the seats on its plan.",
                action: { label: "Upgrade", onPress: () => (upgraded += 1) },
              }),
            }),
          ],
        }),
      {},
    );
    const words = text(tree);
    expect(words.indexOf("Aisha")).toBeLessThan(
      words.indexOf("This Space has used all the seats on its plan."),
    );
    pressCallout(tree, "Upgrade");
    expect(upgraded).toBe(1);
    const alone = draw(
      () =>
        createElement(FormBlock, {
          children: createElement(Callout, {
            body: "History paused to save usage.",
          }),
        }),
      {},
    );
    expect(text(alone)).toContain("History paused to save usage.");
    expect(nodes(alone, "ListItem")).toHaveLength(0);
  }
  onPlatform("ios");
});

test("a progress trailing is the platform's linear bar at the row's end: determinate for a share, indeterminate for null, and VoiceOver hears the share", () => {
  onPlatform("ios");
  const bar = (value: number | null) =>
    nodes(
      draw(FormRow, {
        title: "Reading your messages",
        trailing: { kind: "progress", value },
      }),
      "ProgressView",
    );
  const half = bar(0.45);
  expect(half).toHaveLength(1);
  expect(half[0]!.props.value).toBe(0.45);
  expect(modifierOf(half[0]!, "progressViewStyle")).toMatchObject({
    style: "linear",
  });
  expect(modifierOf(half[0]!, "frame")).toMatchObject({
    width: env.theme.size.control.progress,
  });
  expect(bar(null)[0]!.props.value).toBeUndefined();
  // A finished bar fills its own track, so it reads as a rule and says nothing the words do not (AD0-77): none is drawn.
  expect(bar(1)).toHaveLength(0);
  const spoken = nodes(
    draw(FormRow, {
      title: "Reading your messages",
      subtitle: "2 chats could not be read",
      trailing: { kind: "progress", value: 0.45 },
      onPress: noop,
    }),
    "SwiftButton",
  )[0]!;
  expect(modifierOf(spoken, "accessibilityLabel")).toMatchObject({
    label: "Reading your messages, 2 chats could not be read, 45 percent",
  });
  onPlatform("android");
  const linear = (value: number | null) =>
    nodes(
      draw(FormRow, {
        title: "Reading your messages",
        trailing: { kind: "progress", value },
      }),
      "LinearProgress",
    );
  expect(linear(0.45)).toHaveLength(1);
  expect(linear(0.45)[0]!.props.progress).toBe(0.45);
  expect(linear(null)[0]!.props.progress).toBeUndefined();
  expect(linear(1)).toHaveLength(0);
  // The share is the only thing at the end: no value text, no spinner.
  const row = draw(FormRow, {
    title: "Reading your messages",
    trailing: { kind: "progress", value: 0.45 },
  });
  expect(nodes(row, "CircularProgress")).toHaveLength(0);
  onPlatform("ios");
});

test("PagedSection's lead row comes before its items and its callout after them, on both platforms", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    let invited = 0;
    const tree = draw(PagedSection, {
      title: "Members",
      read: read({ items: MEMBERS }),
      row: (item: r<{ id: string; name: string }>) => ({
        key: item.id,
        title: item.name,
        onPress: noop,
      }),
      noun: "members",
      empty: "No members yet",
      lead: {
        title: "Invite people",
        trailing: { kind: "chevron" },
        onPress: () => (invited += 1),
      },
      callout: { tone: "destructive", body: "You cannot change this member." },
    });
    const words = text(tree);
    expect(words.indexOf("Invite people")).toBeLessThan(words.indexOf("Aisha"));
    expect(words.indexOf("Ben")).toBeLessThan(
      words.indexOf("You cannot change this member."),
    );
    const lead =
      kind === "ios"
        ? nodes(tree, "SwiftButton").find((node) =>
            text(node).includes("Invite people"),
          )!.props.onPress
        : (
            modifierOf(
              nodes(tree, "ListItem").find((node) =>
                text(node).includes("Invite people"),
              )!,
              "clickable",
            ) as unknown as { eventListener: () => void }
          ).eventListener;
    (lead as () => void)();
    expect(invited).toBe(1);
  }
  onPlatform("ios");
});

test("a group's titles start on one edge (AD0-74): its rows share one leading column, as wide as an avatar when one leads, empty on a row with nothing to lead; a row that is off dims its picture and its words (AD0-114)", () => {
  const group = (off: boolean) =>
    draw(FormSection, {
      children: [
        createElement(FormRow, {
          key: "a",
          title: "Invite people",
          leading: { kind: "icon", icon: "invite" },
        }),
        createElement(FormRow, {
          key: "b",
          title: "You",
          subtitle: "Owner",
          leading: { kind: "avatar", name: "You" },
          disabled: off,
        }),
        createElement(FormRow, { key: "c", title: "New messages" }),
      ],
    });
  onPlatform("ios");
  const ios = group(false);
  const width = env.theme.size.avatar.list;
  const widths = everyNode(ios)
    .filter((node: r<Node>) =>
      modifiersOf(node).some((m) => m.$type === "frame"),
    )
    .map((node: r<Node>) => modifierOf(node, "frame").width);
  // The symbol, the avatar's room and the empty column: one width.
  expect(widths.filter((each) => each === width)).toHaveLength(3);
  const dimmed = everyNode(group(true)).filter((node: r<Node>) =>
    modifiersOf(node).some((m) => m.$type === "opacity"),
  );
  expect(dimmed).toHaveLength(1);
  expect(modifierOf(dimmed[0]!, "opacity").opacity).toBe(
    env.theme.state.disabledOpacity,
  );
  onPlatform("android");
  const android = group(true);
  // Every row leads, the plain one with an empty column of the same width.
  expect(nodes(android, "ListItem.LeadingContent")).toHaveLength(3);
  const off = nodes(android, "ListItem")[1]!;
  expect(off.props.colors).toMatchObject({
    supportingContentColor: env.theme.color.text.disabled,
  });
  expect(
    everyNode(android).filter((node: r<Node>) =>
      modifiersOf(node).some((m) => m.$type === "alpha"),
    ),
  ).toHaveLength(1);
  onPlatform("ios");
});

test("on iOS every group's leading column is the avatar's width, so the titles of a whole screen share one edge (AD1-11); a choice with nothing to lead has its title right after its mark on both platforms (AD1-24)", () => {
  const symbols = () =>
    draw(FormSection, {
      children: [
        createElement(FormRow, {
          key: "a",
          title: "Shared memories",
          leading: { kind: "icon", icon: "memory" },
        }),
      ],
    });
  const choices = () =>
    draw(FormSection, {
      children: [
        createElement(FormRow, {
          key: "all",
          title: "Select all chats",
          selection: { kind: "multi", selected: true },
          onPress: noop,
        }),
        createElement(FormRow, {
          key: "mum",
          title: "Mum",
          leading: { kind: "avatar", name: "Mum" },
          selection: { kind: "multi", selected: true },
          onPress: noop,
        }),
      ],
    });
  const widths = (tree: unknown) =>
    everyNode(tree)
      .filter((node: r<Node>) =>
        modifiersOf(node).some((m) => m.$type === "frame"),
      )
      .map((node: r<Node>) => modifierOf(node, "frame").width)
      .filter((width) => width !== undefined);
  onPlatform("ios");
  // A group of symbols alone: the column is the avatar's, not the tile's narrower one.
  expect(widths(symbols())).toEqual([env.theme.size.avatar.list]);
  // Select all: no empty column of its own; only the avatar row has its column.
  expect(widths(choices())).toEqual([env.theme.size.avatar.list]);
  onPlatform("android");
  const items = nodes(choices(), "ListItem");
  expect(nodes(items[0]!, "Checkbox")).toHaveLength(1);
  // The mark alone leads the first row; the second row's mark and avatar sit side by side in a Row.
  expect(nodes(items[0]!, "Row")).toHaveLength(0);
  expect(nodes(items[1]!, "Row").length).toBeGreaterThan(0);
  onPlatform("ios");
});

test("a row whose title is a thing's name (a device) keeps it on one line with an ellipsis on both platforms (AD0-40); other titles wrap", () => {
  const row = (lines?: 1) =>
    draw(FormRow, {
      title: "Aisha's iPhone 17 Pro Max (work)",
      ...(lines === undefined ? {} : { lines }),
    });
  onPlatform("ios");
  const title = (tree: unknown) =>
    nodes(tree, "SwiftText").find(
      (node: r<Node>) => text(node) === "Aisha's iPhone 17 Pro Max (work)",
    )!;
  expect(modifierOf(title(row(1)), "lineLimit").limit).toBe(1);
  expect(modifierOf(title(row(1)), "truncationMode").mode).toBe("tail");
  expect(modifiersOf(title(row())).some((m) => m.$type === "lineLimit")).toBe(
    false,
  );
  onPlatform("android");
  const [compose] = nodes(
    nodes(row(1), "ListItem.HeadlineContent")[0],
    "ComposeText",
  );
  expect(compose?.props).toMatchObject({ maxLines: 1, overflow: "ellipsis" });
  onPlatform("ios");
});
