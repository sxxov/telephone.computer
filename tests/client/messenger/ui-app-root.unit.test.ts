import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  dialogsOf,
  env,
  load,
  mount,
  nodes,
  text,
  useThemeKind,
} from "./ui.support";
import { glyphOf } from "./ui-glyph.support";
import { kitModule } from "./ui-kit.support";

const AppRoot = await load("screens/AppRoot.tsx", "AppRoot");
const { BAR_SYMBOLS } =
  await import("../../../packages/client/messenger/src/ui/symbols");
const overlays = await kitModule("overlays/index.ts");
const dialogs = overlays.dialogs as {
  tell: (options: r<{ title: string; message?: string }>) => Promise<void>;
};
const snackbar = overlays.snackbar as { notify: (text: string) => void };
const { snackbarSlot } = (await kitModule("overlays/snackbar.ts")) as {
  snackbarSlot: { clear: () => void };
};

// The root every route runs in (UL-30): the root layout gives it the routes as children and nothing else draws
// the providers or the hosts of the services.

const types = (tree: unknown): string[] => {
  const seen: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (typeof value === "object" && value !== null) {
      const node = value as { type?: unknown; props?: { children?: unknown } };
      if (typeof node.type === "string") seen.push(node.type);
      visit(node.props?.children);
    }
  };
  visit(tree);
  return seen;
};

test("safe areas wrap the keyboard, and the keyboard wraps the routes, so the conversation follows it", () => {
  useThemeKind("ios");
  const tree = mount(AppRoot, { children: "Routes" }).tree;
  const order = types(tree);
  expect(order.indexOf("SafeAreaProvider")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("SafeAreaProvider")).toBeLessThan(
    order.indexOf("KeyboardProvider"),
  );
  expect(text(tree)).toContain("Routes");
});

test("the hosts of the services are mounted with it: a dialog is drawn over the routes, and the snackbar's host is there", async () => {
  useThemeKind("android");
  const root = mount(AppRoot, { children: "Routes" });
  root.flush();
  expect(nodes(root.tree, "ComposeSnackbar")).toHaveLength(1);
  const told = dialogs.tell({ title: "Could not send", message: "Try again." });
  root.update({ children: "Routes" });
  expect(text(root.tree)).toContain("Routes");
  expect(dialogsOf(root.tree)).toHaveLength(1);
  const [ok] = nodes(root.tree, "TextButton");
  (ok?.props.onClick as () => void)();
  await told;
  root.unmount();
  useThemeKind("ios");
});

test("a snackbar asked for from anywhere is drawn over the routes on iOS", () => {
  useThemeKind("ios");
  const root = mount(AppRoot, { children: "Routes" });
  root.flush();
  snackbar.notify("Saved to Family memories");
  root.flush();
  expect(text(root.tree)).toContain("Saved to Family memories");
  expect(text(root.tree)).toContain("Routes");
  root.unmount();
  snackbarSlot.clear();
});

test("Android draws the bar symbols once at start, in the bar's colour, and a row's chevron in the row's quiet one; iOS draws none", async () => {
  env.native.drawn.length = 0;
  useThemeKind("ios");
  env.system.os = "ios";
  mount(AppRoot, { children: null }).flush();
  expect(env.native.drawn).toEqual([]);
  useThemeKind("android");
  env.system.os = "android";
  try {
    mount(AppRoot, { children: null }).flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    // Every bar symbol is drawn at the bar's size, in the bar's colour; the row's chevron beside them, at the row's
    // size in its quiet colour, so the first native row finds it drawn (AD2-8).
    const chevron = ICONS.forward.android;
    const bar = env.native.drawn.filter((one) => one.symbol !== chevron);
    expect(bar.map((one) => one.symbol).sort()).toEqual(
      [...new Set(BAR_SYMBOLS.map((name) => ICONS[name].android))].sort(),
    );
    for (const one of bar) {
      expect(one.size).toBe(glyphOf("iconButton").box);
      expect(one.color).toBe(env.theme.color.text.primary as string);
    }
    const row = env.native.drawn.filter((one) => one.symbol === chevron);
    expect(row).toHaveLength(1);
    expect(row[0]?.size).toBe(glyphOf("row").box);
    expect(row[0]?.color).toBe(env.theme.color.text.secondary as string);
  } finally {
    env.system.os = "ios";
  }
});
