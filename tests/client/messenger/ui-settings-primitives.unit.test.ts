import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  everyNode,
  load,
  nodes,
  symbols,
  pressable,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
} from "./ui.support";

// The primitives the Settings screen added or extended (UI-09): the icon
// tile, the row action, the confirmation, and the row's chip and leading slot.

const IconTile = await load("components/IconTile.tsx", "IconTile");
const RowAction = await load("components/RowAction.tsx", "RowAction");
const ConfirmDialog = await load(
  "components/ConfirmDialog.tsx",
  "ConfirmDialog",
);
const ListRow = await load("components/ListRow.tsx", "ListRow");
const ToggleRow = await load("components/ToggleRow.tsx", "ToggleRow");

const noop = () => undefined;

test("an icon tile is a 30 pt rounded square on iOS, a 40 pt circle on Android, and is only decoration", () => {
  useThemeKind("ios-glass");
  const ios = draw(IconTile, { icon: "phone", tone: "tint" });
  const [tile] = nodes(ios, "View");
  expect(tile?.props).toMatchObject({ accessible: false });
  expect(styleOf(tile!)).toMatchObject({
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: env.theme.colors.tintContainer,
  });
  expect(symbols(ios, "phone")).toHaveLength(1);
  useThemeKind("android");
  const [round] = nodes(
    draw(IconTile, { icon: "phone", tone: "tint" }),
    "View",
  );
  expect(styleOf(round!)).toMatchObject({
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#9EF0F8",
  });
});

test("a tile takes its network's fill with a white glyph, a kind's avatar tint, or a state's wash", () => {
  useThemeKind("ios-glass");
  const fill = (tone: unknown) =>
    styleOf(nodes(draw(IconTile, { icon: "bell", tone }), "View")[0]!)
      .backgroundColor;
  expect(fill({ network: "whatsapp" })).toBe("#168A4A");
  expect(fill({ network: "instagram" })).toBe("#C1356F");
  expect(fill({ kind: 0 })).toBe(env.theme.avatarTints[0]?.background);
  expect(fill({ kind: 1 })).toBe(env.theme.avatarTints[1]?.background);
  // A kind past the table wraps round to the first tint.
  expect(fill({ kind: 6 })).toBe(env.theme.avatarTints[0]?.background);
  // A wash is a token of its own.
  expect(fill("destructive")).toBe(env.theme.tokens.destructiveWash);
  expect(fill("muted")).toBe(env.theme.colors.fill);
  const glyph = symbols(
    draw(IconTile, { icon: "whatsapp", tone: { network: "whatsapp" } }),
    "whatsapp",
  );
  expect(glyph[0]?.props).toMatchObject({ tintColor: "#FFFFFF", size: 18 });
});

test("a row action is a 44 pt text button with its own screen-reader name, in tint or destructive", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(RowAction, {
    label: "Revoke",
    destructive: true,
    accessibilityLabel: "Revoke Phone added 4 Oct 2026",
    onPress: () => pressed.push("revoke"),
  });
  const [button] = nodes(tree, "Pressable");
  expect(button?.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityLabel: "Revoke Phone added 4 Oct 2026",
    accessibilityState: { disabled: false },
  });
  expect(touchHeight(button!)).toBeGreaterThanOrEqual(44);
  expect(text(tree)).toBe("Revoke");
  expect(styleOf(nodes(tree, "Text")[0]!)).toMatchObject({
    color: env.theme.colors.destructive,
    fontSize: 15,
    fontWeight: "600",
  });
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["revoke"]);
  const quiet = draw(RowAction, { label: "Clear", onPress: noop });
  expect(nodes(quiet, "Pressable")[0]?.props.accessibilityLabel).toBe("Clear");
  expect(styleOf(nodes(quiet, "Text")[0]!).color).toBe(env.theme.colors.tint);
  const off = draw(RowAction, {
    label: "Clear",
    onPress: noop,
    disabled: true,
  });
  expect(nodes(off, "Pressable")[0]?.props).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
});

const confirm = (extra: Record<string, unknown> = {}) => {
  const calls: string[] = [];
  const props = {
    visible: true,
    title: "Revoke iPhone 17?",
    message: "It will be signed out of your account.",
    actions: [
      {
        label: "Revoke",
        tone: "destructive",
        onPress: () => calls.push("revoke"),
      },
    ],
    onCancel: () => calls.push("cancel"),
    ...extra,
  };
  return { calls, tree: draw(ConfirmDialog, props) };
};

test("a confirmation on iOS is a glass sheet over a dim, with the question, the action and Cancel last", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = confirm();
  const [modal] = nodes(tree, "Modal");
  expect(modal?.props).toMatchObject({ transparent: true, visible: true });
  expect(text(tree)).toContain("Revoke iPhone 17?");
  expect(text(tree)).toContain("It will be signed out of your account.");
  const labels = nodes(tree, "Pressable").map(
    (node) => node.props.accessibilityLabel,
  );
  expect(labels).toEqual(["Dismiss Revoke iPhone 17?", "Revoke", "Cancel"]);
  expect(styleOf(nodes(pressable(tree, "Revoke"), "Text")[0]!).color).toBe(
    env.theme.colors.destructive,
  );
  expect(styleOf(nodes(pressable(tree, "Cancel"), "Text")[0]!).color).toBe(
    env.theme.colors.tint,
  );
  // The sheet's top corners are 30 pt, its bottom square against the screen edge.
  const sheet = nodes(tree, "View").find(
    (node) => styleOf(node).borderTopLeftRadius === 30,
  );
  expect(styleOf(sheet!)).toMatchObject({
    borderTopRightRadius: 30,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  });
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  for (const label of ["Revoke", "Cancel"])
    expect(touchHeight(pressable(tree, label))).toBeGreaterThanOrEqual(44);
  (pressable(tree, "Revoke").props.onPress as () => void)();
  (pressable(tree, "Cancel").props.onPress as () => void)();
  (pressable(tree, "Dismiss Revoke iPhone 17?").props.onPress as () => void)();
  (modal?.props.onRequestClose as () => void)();
  expect(calls).toEqual(["revoke", "cancel", "cancel", "cancel"]);
  expect(decorations(tree)).toEqual([]);
});

test("a confirmation can be dismissed without choosing, and is not drawn while it is not visible", () => {
  useThemeKind("ios-glass");
  const hidden = confirm({ visible: false }).tree;
  expect(nodes(hidden, "Modal")[0]?.props.visible).toBe(false);
  const { tree } = confirm({ cancelLabel: "Keep it" });
  expect(text(pressable(tree, "Keep it"))).toBe("Keep it");
});

test("a confirmation can ask for a line of text, which is a labelled 44 pt field in the fill colour", () => {
  useThemeKind("ios-glass");
  const typed: string[] = [];
  const { tree } = confirm({
    title: "New Space",
    field: {
      label: "Space name",
      value: "Fam",
      autoCapitalize: "words",
      onChangeText: (value: string) => typed.push(value),
    },
  });
  const [field] = nodes(tree, "TextInput");
  expect(field?.props).toMatchObject({
    accessibilityLabel: "Space name",
    placeholder: "Space name",
    value: "Fam",
    autoCapitalize: "words",
    autoCorrect: false,
  });
  expect(styleOf(field!)).toMatchObject({
    height: 44,
    backgroundColor: env.theme.colors.fill,
    color: env.theme.colors.label,
  });
  (field?.props.onChangeText as (value: string) => void)("Family");
  expect(typed).toEqual(["Family"]);
  // Without a field there is none.
  expect(nodes(confirm().tree, "TextInput")).toHaveLength(0);
});

test("a provider action is a label-coloured capsule on iOS (black, white in dark) and a filled tint button on Android", () => {
  const actions = [
    { label: "Confirm with Apple", tone: "provider", onPress: noop },
  ];
  useThemeKind("ios-glass");
  const ios = draw(ConfirmDialog, {
    visible: true,
    title: "Delete account?",
    actions,
    onCancel: noop,
  });
  const button = pressable(ios, "Confirm with Apple");
  const fill = everyNode(button).find(
    (node: r<Node>) => styleOf(node).backgroundColor !== undefined,
  );
  expect(styleOf(fill!)).toMatchObject({
    backgroundColor: env.theme.colors.label,
    borderRadius: 25,
  });
  // Its text is the page colour, so it reads on the capsule in light and in dark.
  expect(styleOf(nodes(button, "Text")[0]!).color).toBe(
    env.theme.colors.pageList,
  );
  useThemeKind("android");
  const android = draw(ConfirmDialog, {
    visible: true,
    title: "Delete account?",
    actions,
    onCancel: noop,
  });
  const filled = everyNode(pressable(android, "Confirm with Apple")).find(
    (node: r<Node>) => styleOf(node).backgroundColor !== undefined,
  );
  expect(styleOf(filled!)).toMatchObject({
    backgroundColor: "#006971",
    borderRadius: 20,
  });
});

test("on Android a confirmation is a centred Material dialog with Cancel before its actions and 44 pt touch areas", () => {
  useThemeKind("android");
  const { calls, tree } = confirm();
  const labels = nodes(tree, "Pressable").map(
    (node) => node.props.accessibilityLabel,
  );
  expect(labels).toEqual(["Dismiss Revoke iPhone 17?", "Cancel", "Revoke"]);
  const dialog = nodes(tree, "View").find(
    (node) => styleOf(node).borderTopLeftRadius === 28,
  );
  expect(dialog).toBeDefined();
  expect(
    styleOf(nodes(tree, "View").find((node) => styleOf(node).maxWidth === 312)!)
      .maxWidth,
  ).toBe(312);
  for (const label of ["Cancel", "Revoke"])
    expect(touchHeight(pressable(tree, label))).toBeGreaterThanOrEqual(44);
  (pressable(tree, "Revoke").props.onPress as () => void)();
  expect(calls).toEqual(["revoke"]);
  expect(decorations(tree)).toEqual([]);
});

test("a row can carry a chip on its subtitle line, and says it", () => {
  useThemeKind("ios-glass");
  const tree = draw(ListRow, { title: "This phone", chip: "This device" });
  expect(text(tree)).toBe("This phoneThis device");
  expect(nodes(tree, "View")[0]?.props).toMatchObject({
    accessible: true,
    accessibilityLabel: "This phone, This device",
  });
  expect(touchHeight(nodes(tree, "View")[0]!)).toBeGreaterThanOrEqual(64);
});

test("a profile row is as tall as a chat row, with a semibold title over a 15 pt subtitle", () => {
  useThemeKind("ios-glass");
  const tree = draw(ListRow, {
    title: "Your account",
    subtitle: "Signed in with Apple",
    prominent: true,
  });
  expect(styleOf(nodes(tree, "View")[0]!).minHeight).toBe(76);
  const [title, subtitle] = nodes(tree, "Text");
  expect(styleOf(title!)).toMatchObject({ fontSize: 17, fontWeight: "600" });
  expect(styleOf(subtitle!)).toMatchObject({ fontSize: 15 });
});

test("a tinted row is an action in the tint colour; a plain row is not", () => {
  useThemeKind("ios-glass");
  const color = (props: r<Record<string, unknown>>) =>
    styleOf(
      nodes(draw(ListRow, { title: "Link a chat app", ...props }), "Text")[0]!,
    ).color;
  expect(color({ tinted: true, onPress: noop })).toBe(env.theme.colors.tint);
  expect(color({ onPress: noop })).toBe(env.theme.colors.label);
  expect(color({ tinted: true, destructive: true, onPress: noop })).toBe(
    env.theme.colors.destructive,
  );
});

test("a switch row can lead with an icon tile, which sits before the native switch", () => {
  useThemeKind("ios-glass");
  const leading = createElement(IconTile as never, {
    icon: "bell",
    tone: "tint",
  });
  const tree = draw(ToggleRow, {
    label: "Show sender and message preview",
    value: true,
    leading,
    onValueChange: noop,
  });
  const order = everyNode(tree)
    .map((node) => String(node.type))
    .filter((type) => type === "SymbolView" || type === "Switch");
  expect(order).toEqual(["SymbolView", "Switch"]);
  expect(symbols(tree, "bell")).toHaveLength(1);
  expect(nodes(tree, "Switch")[0]?.props.label).toBe(
    "Show sender and message preview",
  );
});
