import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  mount,
  nodes,
  useThemeKind,
  type Node,
} from "./ui.support";
import "./ui-kit.support";

// The kit's one insert transition (T13's correction rule, UL-72): a row or a section that arrives while its form is on
// screen opens on one short spring with its content fading in, and the rows above it stay put. Rows and sections there at
// the form's first paint draw at once.

const FormRow = await load("lists/FormRow.tsx", "FormRow");
const FormSection = await load("lists/FormSection.tsx", "FormSection");
const FormInsertsContext = await load(
  "lists/native/insertMotion.tsx",
  "FormInsertsContext",
);

type Inserts = {
  settled: () => boolean;
  seen: () => void;
  announce: () => void;
};

/** A form around the section, as `FormScreen` is: whether it has settled, and what the sections tell it. */
function inForm(inserts: r<Inserts>) {
  return (props: r<Record<string, unknown>>) =>
    createElement(FormInsertsContext as never, {
      value: inserts,
      children: createElement(FormSection, {
        children: (props.rows as readonly string[]).map((title: string) =>
          createElement(FormRow, { key: title, title }),
        ),
      }),
    });
}

const calm = (settled: boolean) => {
  const told = { announced: 0, seen: 0 };
  const inserts: Inserts = {
    settled: () => settled,
    seen: () => {
      told.seen += 1;
    },
    announce: () => {
      told.announced += 1;
    },
  };
  return { inserts, told };
};

function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

const section = (tree: unknown): Node => {
  const [found] = nodes(tree, "Section");
  if (found === undefined) throw new Error("No section");
  return found;
};

const animatedValue = (node: r<Node>) =>
  (
    (node.props.modifiers as r<{ $type: string; extra?: number }[]>).find(
      (modifier) => modifier.$type === "animation",
    ) as { extra?: number } | undefined
  )?.extra;

test("iOS: a section animates on its row count, so rows that arrive are inserted on the spring, not in one frame", () => {
  onPlatform("ios");
  const { inserts } = calm(false);
  const mounted = mount(inForm(inserts), { rows: ["This phone"] });
  expect(animatedValue(section(mounted.tree))).toBe(1);
  mounted.update({ rows: ["This phone", "Pixel", "iPad"] });
  expect(animatedValue(section(mounted.tree))).toBe(3);
});

test("iOS: a section that arrives after its form settled is drawn in the commit that raises the form's epoch", () => {
  onPlatform("ios");
  const { inserts, told } = calm(true);
  const mounted = mount(inForm(inserts), { rows: ["Space"] });
  // Its first render draws nothing: the epoch rises first, and both reach the list in one commit.
  expect(nodes(mounted.tree, "Section")).toHaveLength(0);
  mounted.flush();
  expect(told.announced).toBe(1);
  expect(nodes(mounted.tree, "Section")).toHaveLength(1);
  // A section there at the first paint is drawn at once and announces nothing.
  const first = calm(false);
  const at = mount(inForm(first.inserts), { rows: ["Space"] });
  at.flush();
  expect(nodes(at.tree, "Section")).toHaveLength(1);
  expect(first.told.announced).toBe(0);
  expect(first.told.seen).toBeGreaterThan(0);
});

test("Android: a row that arrives in view is wrapped to open on the spring; the rows there at the first paint are not", () => {
  onPlatform("android");
  const { inserts } = calm(false);
  const mounted = mount(inForm(inserts), { rows: ["This phone"] });
  expect(nodes(mounted.tree, "AnimatedVisibility")).toHaveLength(0);
  mounted.update({ rows: ["This phone", "Pixel"] });
  const [entering] = nodes(mounted.tree, "AnimatedVisibility");
  expect(nodes(mounted.tree, "AnimatedVisibility")).toHaveLength(1);
  // It is composed hidden and opens two frames later, the grow and the fade chained.
  expect(entering?.props.visible).toBe(false);
  expect(
    (entering?.props.enterTransition as { names: string[] }).names,
  ).toEqual(["expandVertically", "fadeIn"]);
  // The row stays wrapped while it lives (never mounted again), and the first row still is not.
  mounted.update({ rows: ["This phone", "Pixel", "iPad"] });
  expect(nodes(mounted.tree, "AnimatedVisibility")).toHaveLength(2);
});

test("Android: a section that mounts after its form settled opens whole, its header and every row", () => {
  onPlatform("android");
  const late = draw(inForm(calm(true).inserts), { rows: ["Space", "Remove"] });
  expect(nodes(late, "AnimatedVisibility")).toHaveLength(3);
  const early = draw(inForm(calm(false).inserts), {
    rows: ["Space", "Remove"],
  });
  expect(nodes(early, "AnimatedVisibility")).toHaveLength(0);
});

const ChipBar = await load("controls/ChipBar.tsx", "ChipBar");

/** The values the bar's row and pills animate on, in order (what a change of any of them animates). */
function animatedValues(tree: unknown): (number | undefined)[] {
  return nodes(tree, "HStack").flatMap((node: r<Node>) =>
    ((node.props.modifiers ?? []) as r<{ $type: string; extra?: number }[]>)
      .filter((modifier) => modifier.$type === "animation")
      .map((modifier) => modifier.extra),
  );
}

test("iOS: a pill's count arriving changes the animated value of the bar and of the pill, so the pills spring to their new widths instead of jumping", () => {
  onPlatform("ios");
  const bar = (count: number | "pending") =>
    draw(ChipBar, {
      items: [
        { key: "all", label: "All", count: 15 },
        { key: "work", label: "Work", count },
      ],
      selected: "all",
      onChange: () => undefined,
      accessibilityLabel: "Spaces",
    });
  const pending = animatedValues(bar("pending"));
  const settled = animatedValues(bar(3));
  expect(pending.length).toBeGreaterThan(2);
  expect(settled).not.toEqual(pending);
  // The bar's value is the same for two counts of the same width, and differs when a digit is added.
  expect(animatedValues(bar(4))).toEqual(settled);
  expect(animatedValues(bar(30))).not.toEqual(settled);
});
