import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  mount,
  nodes,
  text,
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

test("iOS: rows that arrive after the form settled are held back one commit and drawn in the commit that raises the form's epoch, so the list inserts them on the spring", () => {
  onPlatform("ios");
  let settled = false;
  const told = { announced: 0 };
  const inserts: Inserts = {
    settled: () => settled,
    seen: () => undefined,
    announce: () => {
      told.announced += 1;
    },
  };
  const mounted = mount(inForm(inserts), { rows: ["This phone"] });
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(1);
  settled = true;
  mounted.update({ rows: ["This phone", "Pixel", "iPad"] });
  // The commit that brings the rows draws the row it had and no more; its effect raises the epoch and admits the rest.
  expect(section(mounted.tree).props.children).toHaveLength(1);
  mounted.flush();
  expect(told.announced).toBe(1);
  expect(section(mounted.tree).props.children).toHaveLength(3);
  // The same rows again are not an arrival.
  mounted.update({ rows: ["This phone", "Pixel", "iPad"] });
  mounted.flush();
  expect(told.announced).toBe(1);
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
  expect(nodes(at.tree, "Section")).toHaveLength(1);
  at.flush();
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

test("Android: a row's subtitle replaces its ink by a cross-fade, the ink fading out as the words fade in, never in one frame", async () => {
  onPlatform("android");
  const row = (extra: r<Record<string, unknown>>) => ({
    title: "Muted chats",
    onPress: () => undefined,
    ...extra,
  });
  const mounted = mount(FormRow, row({ subtitlePending: true }));
  const layers = () =>
    nodes(mounted.tree, "AnimatedVisibility").map((node: r<Node>) => ({
      visible: node.props.visible,
    }));
  // Waiting: the ink alone, whole.
  expect(layers()).toEqual([{ visible: true }]);
  mounted.update(row({ subtitle: "3 chats muted" }));
  mounted.flush();
  // The words are composed hidden for two frames, the ink still whole: an animation started with its view would end at once.
  expect(layers()).toEqual([{ visible: true }, { visible: false }]);
  await Bun.sleep(80);
  mounted.flush();
  // Then both layers change together: the ink fades out as the words fade in.
  expect(layers()).toEqual([{ visible: false }, { visible: true }]);
  // A subtitle there at first paint is the words alone, with no wrapper.
  const settled = draw(FormRow, row({ subtitle: "3 chats muted" }));
  expect(nodes(settled, "AnimatedVisibility")).toHaveLength(0);
});

test("iOS: a group that shrinks (placeholders giving way to a failure row) is the same mechanism: the rows it had stay for one commit, then the list removes them on the epoch's spring", () => {
  onPlatform("ios");
  const told = { announced: 0 };
  const inserts: Inserts = {
    settled: () => true,
    seen: () => undefined,
    announce: () => {
      told.announced += 1;
    },
  };
  const mounted = mount(inForm(inserts), { rows: ["slot-0", "slot-1"] });
  mounted.flush();
  expect(told.announced).toBe(1);
  expect(section(mounted.tree).props.children).toHaveLength(2);
  mounted.update({ rows: ["status"] });
  expect(section(mounted.tree).props.children).toHaveLength(2);
  mounted.flush();
  expect(told.announced).toBe(2);
  expect(section(mounted.tree).props.children).toHaveLength(1);
});

const PagedSection = await load("lists/PagedSection.tsx", "PagedSection");

const DEVICES = ["This phone", "Pixel 9", "iPad"];

/** A paged group of devices as the form holds it: `answered` rows or still pending, over `rows` placeholders. */
function pagedIn(inserts: r<Inserts>) {
  return (props: r<Record<string, unknown>>) =>
    createElement(FormInsertsContext as never, {
      value: inserts,
      children: createElement(PagedSection as never, {
        title: "Devices",
        noun: "devices",
        empty: "No devices",
        skeleton: {
          leading: "tile",
          subtitle: true,
          trailing: "button",
          rows: props.slots,
        },
        read: {
          items: props.items ?? [],
          state:
            props.failed === true
              ? "failed"
              : props.items === undefined
                ? "pending"
                : "ready",
          failed: props.failed === true,
          hasMore: false,
          loadingMore: false,
          loadMore: () => undefined,
          retry: () => undefined,
        },
        row: (name: string) => ({ key: name, title: name }),
      }),
    });
}

/** Past the cover's hold and its fade. */
const coverGone = () => Bun.sleep(400);

test("iOS: while the cover of the rows that stay is up, the rows beyond the placeholders wait; they are inserted in a commit of their own once it is gone, so the anchor row is not part of the animated commit", async () => {
  onPlatform("ios");
  let settled = false;
  const told = { announced: 0 };
  const inserts: Inserts = {
    settled: () => settled,
    seen: () => undefined,
    announce: () => {
      told.announced += 1;
    },
  };
  const mounted = mount(pagedIn(inserts), { slots: 1 });
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(1);
  settled = true;
  // The answer has three rows over one placeholder: the first takes the slot; the others are not drawn, and nothing is announced.
  mounted.update({ slots: 1, items: DEVICES });
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(1);
  expect(told.announced).toBe(0);
  // The cover is gone: now the two arrive, held one commit and drawn in the commit that raises the epoch.
  await coverGone();
  mounted.flush();
  expect(told.announced).toBe(1);
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(3);
});

test("iOS: the rows that arrive in view are wrapped to show their content after the first third of the spring, for as long as they live; the row that was there is not", () => {
  onPlatform("ios");
  let settled = false;
  const inserts: Inserts = {
    settled: () => settled,
    seen: () => undefined,
    announce: () => undefined,
  };
  const mounted = mount(inForm(inserts), { rows: ["This phone"] });
  mounted.flush();
  settled = true;
  mounted.update({ rows: ["This phone", "Pixel"] });
  mounted.flush();
  const wrapped = () =>
    (section(mounted.tree).props.children as readonly r<Node>[]).map(
      (child) => child.type === "VStack",
    );
  expect(wrapped()).toEqual([false, true]);
  // The wrapper's content is invisible until it fades in.
  const [, entering] = nodes(mounted.tree, "VStack");
  const modifiers = (entering?.props.modifiers ?? []) as r<
    { $type: string; opacity?: number }[]
  >;
  expect(modifiers.map((modifier) => modifier.$type)).toEqual([
    "opacity",
    "animation",
    "onAppear",
  ]);
  mounted.update({ rows: ["This phone", "Pixel", "iPad"] });
  mounted.flush();
  expect(wrapped()).toEqual([false, true, true]);
});

test("iOS: a group that answers with fewer rows than it had placeholders keeps the leaving placeholders under their whole cover until the rows that stay are revealed, then removes them in a commit of their own", async () => {
  onPlatform("ios");
  let settled = false;
  const told = { announced: 0 };
  const inserts: Inserts = {
    settled: () => settled,
    seen: () => undefined,
    announce: () => {
      told.announced += 1;
    },
  };
  const mounted = mount(pagedIn(inserts), { slots: 2 });
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(2);
  settled = true;
  mounted.update({ slots: 2, items: ["This phone"] });
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(2);
  expect(told.announced).toBe(0);
  await coverGone();
  mounted.flush();
  expect(told.announced).toBe(1);
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(1);
});

test("Android: a placeholder that will not become a row closes on the platform's exit and stays in the list, closed; a group that opened with its rows draws no placeholder", async () => {
  onPlatform("android");
  const { inserts } = calm(false);
  const mounted = mount(pagedIn(inserts), { slots: 2 });
  mounted.flush();
  const visible = () =>
    nodes(mounted.tree, "AnimatedVisibility").map(
      (node: r<Node>) => node.props.visible,
    );
  // Both placeholders are in a slot that can close, visible.
  expect(visible()).toEqual([true, true]);
  mounted.update({ slots: 2, items: ["This phone"] });
  mounted.flush();
  // The row that stays keeps its slot; the other is still composed and closes.
  expect(visible()).toEqual([true, false]);
  // The leaving row is drawn while its exit runs; it is taken out of the exit when it is a few pixels tall, so the platform's last
  // pixels never draw as a loose line with square ends under the card (UL-72-BAR-1 New 1).
  const leaving = () => nodes(mounted.tree, "AnimatedVisibility")[1];
  expect(nodes(leaving()!, "ListItem").length).toBeGreaterThan(0);
  // The row that stays has the group's bottom corners from the frame the exit starts, so the card is one rounded silhouette while the other shrinks.
  const survivor = nodes(mounted.tree, "Column")[1];
  expect(
    (
      (survivor?.props.modifiers ?? []) as r<
        { shape?: { corners: { bottomStart: number } } }[]
      >
    ).find((modifier) => modifier.shape !== undefined)?.shape?.corners
      .bottomStart,
  ).toBeGreaterThan(8);
  await Bun.sleep(400);
  mounted.flush();
  expect(nodes(leaving()!, "ListItem")).toHaveLength(0);
  // It stays in the list at no height (a lazy list keyed by position shows the items after a removed one stale for a frame), and the section counts its corners without it.
  expect(visible()).toEqual([true, false]);
  const corners = () =>
    nodes(mounted.tree, "Column")
      .slice(1)
      .map(
        (column: r<Node>) =>
          (
            (
              column.props.modifiers as r<
                { shape?: { corners: { bottomStart: number } } }[]
              >
            ).find((modifier) => modifier.shape !== undefined) as {
              shape: { corners: { bottomStart: number } };
            }
          ).shape.corners.bottomStart,
      );
  // The row that stays is the group's last segment: its bottom corners are the group's outer ones, as if the closed row were not there.
  expect(corners()[0]).toBeGreaterThan(8);
  // Rows that were there at first paint have no placeholder to close.
  const first = draw(pagedIn(inserts), { slots: 2, items: ["This phone"] });
  expect(
    nodes(first, "AnimatedVisibility").map((n: r<Node>) => n.props.visible),
  ).toEqual([true]);
});

test("iOS: a group whose count was never known holds one slot in its first frame, its loader's words coming up after 300 ms, and the first row takes that slot under it", async () => {
  onPlatform("ios");
  const inserts: Inserts = {
    settled: () => true,
    seen: () => undefined,
    announce: () => undefined,
  };
  const mounted = mount(pagedIn(inserts), { slots: "unknown" });
  mounted.flush();
  // One slot's room from the first frame (its row is the shape's own placeholder under an opaque cover), no words yet.
  expect(section(mounted.tree).props.children).toHaveLength(1);
  expect(text(mounted.tree)).not.toContain("Reading devices");
  await Bun.sleep(450);
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(1);
  expect(text(mounted.tree)).toContain("Reading devices");
  // The row under the loader has no Revoke button: the system draws a button's glass above the loader's cover.
  expect(text(mounted.tree)).not.toContain("Revoke");
  // The answer's first row takes the same slot (the same key, so the platform updates it in place); the loader fades out over it.
  mounted.update({ slots: "unknown", items: ["Pixel 9"] });
  mounted.flush();
  const slot = (section(mounted.tree).props.children as readonly r<Node>[])[0];
  expect(slot).toBeDefined();
  expect(text(mounted.tree)).toContain("Pixel 9");
  expect(text(mounted.tree)).toContain("Reading devices");
  await coverGone();
  mounted.flush();
  expect(text(mounted.tree)).not.toContain("Reading devices");
});

test("iOS: a read that answers quickly with no remembered count never shows the loader's words", async () => {
  onPlatform("ios");
  const inserts: Inserts = {
    settled: () => true,
    seen: () => undefined,
    announce: () => undefined,
  };
  const mounted = mount(pagedIn(inserts), { slots: "unknown" });
  mounted.flush();
  mounted.update({ slots: "unknown", items: ["Pixel 9"] });
  mounted.flush();
  await Bun.sleep(450);
  mounted.flush();
  expect(text(mounted.tree)).not.toContain("Reading devices");
});

test("iOS: the first page's failure row takes the slot the loader row stood in, under the loader, so nothing is blank between them", async () => {
  onPlatform("ios");
  const inserts: Inserts = {
    settled: () => true,
    seen: () => undefined,
    announce: () => undefined,
  };
  const mounted = mount(pagedIn(inserts), { slots: "unknown" });
  mounted.flush();
  await Bun.sleep(450);
  mounted.flush();
  mounted.update({ slots: "unknown", failed: true, items: [] });
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(1);
  expect(text(mounted.tree)).toContain("Try again");
  expect(text(mounted.tree)).toContain("Reading devices");
  await coverGone();
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(1);
  expect(text(mounted.tree)).toContain("Try again");
  expect(text(mounted.tree)).not.toContain("Reading devices");
});

test("a group that answered with none holds no slot: it draws nothing while it reads, and no loader", async () => {
  onPlatform("ios");
  const inserts: Inserts = {
    settled: () => true,
    seen: () => undefined,
    announce: () => undefined,
  };
  const mounted = mount(pagedIn(inserts), { slots: 0 });
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(0);
  await Bun.sleep(450);
  mounted.flush();
  expect(section(mounted.tree).props.children).toHaveLength(0);
  expect(text(mounted.tree)).not.toContain("Reading devices");
});

test("the failure row that takes a slot is as tall as the slot's row (the shape's lines), so the swap moves nothing under it", async () => {
  onPlatform("ios");
  const inserts: Inserts = {
    settled: () => true,
    seen: () => undefined,
    announce: () => undefined,
  };
  const least = (tree: unknown) =>
    nodes(tree, "HStack")
      .flatMap(
        (node: r<Node>) =>
          (node.props.modifiers ?? []) as r<
            { $type: string; minHeight?: number }[]
          >,
      )
      .map((modifier) => modifier.minHeight ?? 0)
      // The buttons' own frames are far smaller than a row's.
      .filter((height: number) => height > 36);
  const mounted = mount(pagedIn(inserts), { slots: 2 });
  mounted.flush();
  expect(least(mounted.tree)).toEqual([]);
  mounted.update({ slots: 2, failed: true, items: [] });
  mounted.flush();
  // Two lines (the shape has a subtitle) at the setting role's height, less the list's own insets.
  expect(least(mounted.tree)).toEqual([40]);
});
