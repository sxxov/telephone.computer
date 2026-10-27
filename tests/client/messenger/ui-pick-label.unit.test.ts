import { expect, test } from "bun:test";
import { draw, load, nodes, text, useThemeKind } from "./ui.support";
import { pickLabel } from "../../../packages/client/messenger/src/ui/patterns/pickLabel";

// AD2-18: the picked strip labels a pick by a short name, never by a fragment
// of a number ("+1"), which sits where "+1 more" would.

const SelectedStrip = await load("patterns/SelectedStrip.tsx", "SelectedStrip");

test("a pick is its name's first word; a chat titled with a number and the name its owner set is that name; a bare number is its last digits", () => {
  expect(pickLabel("Aisha Rahman")).toBe("Aisha");
  expect(pickLabel("  Mei  ")).toBe("Mei");
  expect(pickLabel("+1 555-010-0006 ~Ben")).toBe("Ben");
  expect(pickLabel("~Ben")).toBe("Ben");
  expect(pickLabel("+60 12-345 6789")).toBe("6789");
  expect(pickLabel("(555) 010-0006")).toBe("0006");
});

test("the strip draws each pick under its avatar by that label", () => {
  useThemeKind("ios");
  const tree = draw(SelectedStrip, {
    items: [
      { key: "a", name: "Aisha Rahman" },
      { key: "b", name: "+1 555-010-0006 ~Ben" },
    ],
    onRemove: () => undefined,
  });
  const words = nodes(tree, "Text").map(text);
  expect(words).toContain("Aisha");
  expect(words).toContain("Ben");
  expect(words).not.toContain("+1");
});
