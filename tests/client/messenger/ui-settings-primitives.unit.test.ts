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
    backgroundColor: env.theme.tokens.accent,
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
    backgroundColor: "#E5E5E5",
  });
});

test("a tile takes its network's fill with a white glyph, a Space icon colour, or a state's wash", () => {
  useThemeKind("ios-glass");
  const fill = (tone: unknown) =>
    styleOf(nodes(draw(IconTile, { icon: "bell", tone }), "View")[0]!)
      .backgroundColor;
  expect(fill({ network: "whatsapp" })).toBe("#168A4A");
  expect(fill({ network: "instagram" })).toBe("#C1356F");
  expect(fill({ kind: 0 })).toBe(env.theme.spaceIconTints[0]?.background);
  expect(fill({ kind: 1 })).toBe(env.theme.spaceIconTints[1]?.background);
  // A kind past the table wraps round to the first tint.
  expect(fill({ kind: 6 })).toBe(env.theme.spaceIconTints[0]?.background);
  // The Space icon colours are not the avatar's grey.
  for (const kind of [0, 1, 2, 3, 4, 5])
    expect(fill({ kind })).not.toEqual(env.theme.avatar.background);
  // A wash is a token of its own.
  expect(fill("destructive")).toBe(env.theme.tokens.destructiveWash);
  expect(fill("muted")).toBe(env.theme.tokens.muted);
  // Neutral is the avatar's grey, for a colour there is nothing to say with.
  expect(fill("neutral")).toBe(env.theme.avatar.background);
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
    color: env.theme.tokens.destructive,
    fontSize: 15,
    fontWeight: "600",
  });
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["revoke"]);
  const quiet = draw(RowAction, { label: "Clear", onPress: noop });
  expect(nodes(quiet, "Pressable")[0]?.props.accessibilityLabel).toBe("Clear");
  expect(styleOf(nodes(quiet, "Text")[0]!).color).toBe(
    env.theme.tokens.primary,
  );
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
  expect(color({ tinted: true, onPress: noop })).toBe(env.theme.tokens.primary);
  expect(color({ onPress: noop })).toBe(env.theme.tokens.foreground);
  expect(color({ tinted: true, destructive: true, onPress: noop })).toBe(
    env.theme.tokens.destructive,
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
