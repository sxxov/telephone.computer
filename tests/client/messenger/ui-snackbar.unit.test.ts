import { expect, test } from "bun:test";
import {
  env,
  mount,
  nodes,
  modifiersOf,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";

// The iOS snackbar (OWN-1, T17): the system's Liquid Glass in a capsule that
// hugs its words, at most the width between the page's margins, 44 pt tall,
// its action a label-colour button at the end; never an app-drawn black slab.

const overlays = await kitModule("overlays/index.ts");
const SnackbarHost = overlays.SnackbarHost as Component;
const snackbar = overlays.snackbar as {
  notify: (
    text: string,
    options?: r<{ action?: { label: string; onPress: () => void } }>,
  ) => void;
};
const { snackbarSlot } = (await kitModule("overlays/snackbar.ts")) as {
  snackbarSlot: { clear: () => void };
};

/** The glass capsule of a drawn host. */
function capsuleOf(tree: unknown): Node | undefined {
  return nodes(tree, "HStack").find((node: r<Node>) =>
    modifiersOf(node).some((modifier) => modifier.$type === "glassEffect"),
  );
}

test("the iOS snackbar is one regular-glass capsule that hugs its words, centred, no wider than the page's margins allow, with no fill of its own", () => {
  useThemeKind("ios");
  const host = mount(SnackbarHost, {});
  snackbar.notify("Saved to your memories");
  host.flush();
  expect(text(host.tree)).toContain("Saved to your memories");
  const capsule = capsuleOf(host.tree);
  expect(capsule).toBeDefined();
  const kinds = modifiersOf(capsule!);
  expect(kinds.find((m) => m.$type === "glassEffect")).toMatchObject({
    shape: "capsule",
    glass: { variant: "regular" },
  });
  // Hugs: the host takes its size from the capsule, which is centred; the widest it goes is the window less the 16 pt margins.
  const [host1] = nodes(host.tree, "SwiftHost");
  expect(host1?.props.matchContents).toBe(true);
  const frame = kinds.find((m) => m.$type === "frame");
  expect(frame).toMatchObject({
    minHeight: env.theme.size.hit,
    maxWidth: env.window.width - 2 * env.theme.spacing[4],
  });
  expect(styleOf(nodes(host.tree, "Animated.View")[0]!).alignItems).toBe(
    "center",
  );
  // Nothing the app draws behind it: no fill, rim or shadow.
  expect(
    kinds.some((m) => m.$type === "background" || m.$type === "shadow"),
  ).toBe(false);
  expect(nodes(host.tree, "SwiftButton")).toHaveLength(0);
  snackbarSlot.clear();
  host.unmount();
});

test("the iOS snackbar's action is a label-colour button after the words, never an accent fill", () => {
  useThemeKind("ios");
  const host = mount(SnackbarHost, {});
  const pressed: string[] = [];
  snackbar.notify("Saved to Family memories", {
    action: { label: "Undo", onPress: () => pressed.push("undo") },
  });
  host.flush();
  const [button] = nodes(host.tree, "SwiftButton");
  expect(button).toBeDefined();
  expect(text(button)).toBe("Undo");
  const words = nodes(button, "SwiftText")[0]!;
  expect(
    modifiersOf(words).find((m) => m.$type === "foregroundStyle")?.style,
  ).toBe(env.theme.color.text.primary);
  expect(modifiersOf(words).some((m) => m.$type === "background")).toBe(false);
  (button!.props.onPress as () => void)();
  expect(pressed).toEqual(["undo"]);
  snackbarSlot.clear();
  host.unmount();
});
