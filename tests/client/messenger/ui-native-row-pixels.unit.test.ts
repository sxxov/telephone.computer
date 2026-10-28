import { expect, test } from "bun:test";
import {
  env,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  useThemeKind,
  type Node,
} from "./ui.support";
import "./ui-kit.support";

// A native iOS row's height (N4): SwiftUI sizes a row from its words, whose line
// heights are not whole pixels, so the rows of a group stood between pixels and
// each pair of fills left a line of the page's colour. A row measures its
// content and takes a minimum height of the next whole pixel.

const FormRow = await load("lists/FormRow.tsx", "FormRow");

const noop = () => undefined;

test("iOS: a native row measures its own content and takes a height of a whole number of pixels, so the grouped rows' fills meet (N4)", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const mounted = mount(FormRow, {
    title: "Aisha Rahman",
    subtitle: "WhatsApp",
    onPress: noop,
  });
  const content = () =>
    nodes(mounted.tree, "HStack").find((node: r<Node>) =>
      modifiersOf(node).some(
        (modifier: r<{ $type: string }>) =>
          modifier.$type === "onGeometryChange",
      ),
    )!;
  // Not measured yet: the content is watched and its minimum height is nothing; the modifiers are the same ones every time, so the
  // row's view keeps its structure and SwiftUI does not build its content again when the first report comes.
  expect(
    modifiersOf(content()).map((m: r<{ $type: string }>) => m.$type),
  ).toEqual(["onGeometryChange", "frame", "animation", "contentShape"]);
  expect(modifierOf(content(), "frame")).toMatchObject({ minHeight: 0 });
  const report = (height: number) => {
    const listener = modifierOf(content(), "onGeometryChange")
      .eventListener as (frame: r<{ height: number }>) => void;
    listener({ height });
    mounted.flush();
  };
  // 40.22 pt of words: the minimum is the next whole pixel (the test's screen has one pixel to the point).
  report(40.22);
  expect(modifierOf(content(), "frame")).toMatchObject({ minHeight: 41 });
  // A height that is whole already, by a float's error, does not grow a pixel; and the measure follows the words either way.
  report(40.00000001);
  expect(modifierOf(content(), "frame")).toMatchObject({ minHeight: 40 });
  report(52.5);
  expect(modifierOf(content(), "frame")).toMatchObject({ minHeight: 53 });
  expect(
    modifiersOf(content()).map((m: r<{ $type: string }>) => m.$type),
  ).toEqual(["onGeometryChange", "frame", "animation", "contentShape"]);
});
