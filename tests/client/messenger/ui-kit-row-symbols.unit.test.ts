import { expect, test } from "bun:test";
import {
  draw,
  env,
  load,
  modifierOf,
  nodes,
  text,
  useThemeKind,
  type Node,
  rawText,
} from "./ui.support";

// What a row draws around its words (ui-library.md §7.3, art director round 3):
// the symbols take the one weight mapping the icons do (AD3-1), and the
// supporting text keeps the last words of each line together (AD0-66, AD3-3).

const FormRow = await load("lists/FormRow.tsx", "FormRow");
const { ICONS } =
  await import("../../../packages/client/messenger/src/ui/icons");

const noop = () => undefined;

function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

test("iOS: the symbols a row draws take the one mapping the React Native icons do: the leading symbol and the choice's mark one step above the title's weight (AD3-1)", () => {
  onPlatform("ios");
  const tree = draw(FormRow, {
    title: "Account",
    leading: { kind: "icon", icon: "person" },
    selection: { kind: "multi", selected: true },
    onPress: noop,
  });
  const marks = nodes(tree, "SwiftImage").filter(
    (node: r<Node>) => node.props.systemName !== ICONS.forward.ios,
  );
  expect(marks).toHaveLength(2);
  for (const mark of marks)
    expect(modifierOf(mark, "font")).toMatchObject({
      textStyle: "body",
      weight: "medium",
    });
});

test("a row's supporting text keeps the last words of each line together, so a wrapped line never leaves a time's unit or \"this month\" alone, and a screen reader still hears it whole (AD0-66, AD3-3)", () => {
  const subtitle = "1 of 100 seats used\n21 of 5,000,000 messages this month";
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const tree = draw(FormRow, { title: "Company", subtitle, onPress: noop });
    expect(rawText(tree)).toContain("messages\u00A0this\u00A0month");
    expect(rawText(tree)).toContain("seats\u00A0used");
    const button = nodes(tree, kind === "ios" ? "SwiftButton" : "ListItem")[0];
    if (kind === "ios")
      expect(modifierOf(button!, "accessibilityLabel")).toMatchObject({
        label: `Company, ${subtitle}`,
      });
  }
  onPlatform("ios");
});
