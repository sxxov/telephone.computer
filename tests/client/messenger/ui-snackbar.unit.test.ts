import { expect, test } from "bun:test";
import {
  env,
  mount,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";

// The iOS snackbar's two forms (AD2-14): with an action the capsule spans the
// margins and the message takes the room the action leaves; with none the
// message sizes the capsule, which a message that took `flex: 1` in a capsule
// with no width of its own drew empty. The tests pin the layout rule.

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

/** The capsule of a drawn host. */
function capsuleOf(tree: unknown): Node | undefined {
  return nodes(tree, "View").find(
    (node: r<Node>) =>
      styleOf(node).backgroundColor === env.theme.color.accent.fill,
  );
}

test("the iOS plain snackbar keeps the margins and lets its message size the capsule, so the words show (AD2-14)", () => {
  useThemeKind("ios");
  const host = mount(SnackbarHost, {});
  snackbar.notify("Saved to your memories");
  host.flush();
  expect(text(host.tree)).toContain("Saved to your memories");
  const capsule = capsuleOf(host.tree);
  expect(styleOf(capsule!)).toMatchObject({
    marginHorizontal: env.theme.spacing[4],
  });
  expect(styleOf(capsule!).alignSelf).toBeUndefined();
  // The box around the words shrinks to them; `flex: 1` there took no width at all in a capsule sized by its content.
  const words = nodes(host.tree, "Text")[0];
  expect(words?.props.numberOfLines).toBe(2);
  const boxes = nodes(host.tree, "View").filter((node: r<Node>) =>
    nodes(node, "Text").includes(words!),
  );
  expect(boxes.map((box: r<Node>) => styleOf(box).flex)).not.toContain(1);
  expect(boxes.map((box: r<Node>) => styleOf(box).flexShrink)).toContain(1);
  snackbarSlot.clear();
  host.unmount();
});

test("the iOS snackbar with an action spans the margins and its message takes the room the action leaves (AD1-31)", () => {
  useThemeKind("ios");
  const host = mount(SnackbarHost, {});
  snackbar.notify("Saved to Family memories", {
    action: { label: "Undo", onPress: () => undefined },
  });
  host.flush();
  const capsule = capsuleOf(host.tree);
  expect(styleOf(capsule!)).toMatchObject({
    alignSelf: "stretch",
    marginHorizontal: env.theme.spacing[4],
  });
  const words = nodes(host.tree, "Text")[0];
  const boxes = nodes(host.tree, "View").filter((node: r<Node>) =>
    nodes(node, "Text").includes(words!),
  );
  expect(boxes.map((box: r<Node>) => styleOf(box).flex)).toContain(1);
  snackbarSlot.clear();
  host.unmount();
});
