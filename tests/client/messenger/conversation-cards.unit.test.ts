import { expect, test } from "bun:test";
import {
  bubbleFixture,
  call,
  draw,
  glyphs,
  labelled,
  loadSource,
  nodes,
  symbols,
  styleOf,
  text,
  env,
  useThemeKind,
} from "./conversation.support";
import { option } from "./suggestion-options.support";

const SuggestionCard = await loadSource(
  "features/conversation/components/SuggestionCard.tsx",
  "SuggestionCard",
);
const MemoryPopoverView = await loadSource(
  "features/conversation/components/MemoryPopoverView.tsx",
  "MemoryPopoverView",
);
const SendRows = await loadSource(
  "features/conversation/components/SendRows.tsx",
  "SendRows",
);

// The inline suggestion card (C128), the memory popover's content, and the
// user's own sends with their U05 marks.

const OPTIONS = [
  "I can pick her up, I'll leave at 10:30",
  "Can't make 11, can someone else go? I can do 12:30",
  "Which clinic ah? Send me the location",
];
const SUGGESTED = OPTIONS.map((text) => option(text));

function card(overrides: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    replied: null,
    view: { kind: "options", options: SUGGESTED },
    picked: false,
    indent: 44,
    onPick: (value: string) => calls.push(`pick:${value}`),
    onMore: () => calls.push("more"),
    onRetry: () => calls.push("retry"),
    ...overrides,
  };
  useThemeKind("ios-glass");
  return { tree: draw(SuggestionCard, props), calls };
}

test("the first suggestion beams into the composer in full, and nothing is sent", () => {
  const { tree, calls } = card();
  const first = labelled(tree, OPTIONS[0]!)[0]!;
  expect(first.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityHint: "Puts this reply in the message field",
  });
  call(first, "onPress");
  // The composer is filled with the whole text; sending stays an explicit tap on Send.
  expect(calls).toEqual([`pick:${OPTIONS[0]}`]);
  expect(glyphs(first)).toEqual(["insert"]);
  // Once the text is in the composer the row shows the check.
  const picked = card({ picked: true });
  expect(glyphs(labelled(picked.tree, OPTIONS[0]!)[0])).toEqual(["check"]);
});

test("the faded second suggestion opens the reply sheet, and the third is not shown", () => {
  const { tree, calls } = card();
  const more = labelled(tree, "Show more reply suggestions")[0]!;
  call(more, "onPress");
  expect(calls).toEqual(["more"]);
  expect(text(more)).toBe(OPTIONS[1]!);
  expect(text(tree)).not.toContain(OPTIONS[2]);
  // It fades out under a gradient and is clipped to 44 pt.
  expect(styleOf(more)).toMatchObject({ height: 44, overflow: "hidden" });
  expect(
    nodes(more, "View").some((node) =>
      String(styleOf(node).experimental_backgroundImage).includes(
        "linear-gradient",
      ),
    ),
  ).toBe(true);
});

test("the card lines up with the incoming bubbles: 78% wide, after the avatar column, glass with a radius of 20", () => {
  const { tree } = card();
  const surface = nodes(tree, "GlassView")[0]!;
  expect(styleOf(surface)).toMatchObject({
    width: "78%",
    marginLeft: 44,
    alignSelf: "flex-start",
    borderTopLeftRadius: 20,
  });
  // Rows are inset 6, so their corners are 14.
  expect(styleOf(labelled(tree, OPTIONS[0]!)[0]!)).toMatchObject({
    borderRadius: 14,
    backgroundColor: env.theme.colors.tintContainer,
    minHeight: 44,
  });
  expect(text(tree)).toContain("Suggested");
  expect(glyphs(tree)[0]).toBe("memory");
  const direct = nodes(card({ indent: 0 }).tree, "GlassView")[0]!;
  expect(styleOf(direct).marginLeft).toBe(0);
  useThemeKind("android");
  const android = nodes(
    draw(SuggestionCard, {
      replied: null,
      view: { kind: "options", options: SUGGESTED },
      picked: false,
      indent: 44,
      onPick: () => undefined,
      onMore: () => undefined,
      onRetry: () => undefined,
    }),
    "View",
  )[0]!;
  expect(styleOf(android).borderTopLeftRadius).toBe(16);
});

test("a real reply comes first as '<Name> already replied' with its quote, as the reply sheet shows it", () => {
  const { tree } = card({
    replied: { name: "Daniel", text: "I'm near there, I can go" },
  });
  const body = text(tree);
  expect(body.indexOf("Daniel already replied")).toBeGreaterThanOrEqual(0);
  expect(body.indexOf("Daniel already replied")).toBeLessThan(
    body.indexOf("Suggested"),
  );
  expect(body).toContain("I'm near there, I can go");
  expect(glyphs(tree)[0]).toBe("reply");
  // Without a real reply there is no such row: nothing is inferred.
  expect(text(card().tree)).not.toContain("already replied");
});

test("the card keeps its size while suggestions load, fail or are fewer, so the chat never moves", () => {
  const rows = (view: r<Record<string, unknown>>) => {
    const { tree } = card({ view });
    return [...nodes(tree, "View"), ...nodes(tree, "Pressable")].filter(
      (node) =>
        styleOf(node).height === 44 && styleOf(node).overflow === "hidden",
    ).length;
  };
  // The second row's 44 pt is held in every state.
  expect(rows({ kind: "options", options: SUGGESTED })).toBe(1);
  expect(rows({ kind: "options", options: [SUGGESTED[0]!] })).toBe(1);
  expect(rows({ kind: "loading" })).toBe(1);
  expect(text(card({ view: { kind: "loading" } }).tree)).toContain(
    "Reading suggestions…",
  );
  expect(text(card({ view: { kind: "generating" } }).tree)).toContain(
    "Preparing suggestions…",
  );
  expect(
    text(
      card({
        view: { kind: "note", text: "This message has not been read yet." },
      }).tree,
    ),
  ).toContain("This message has not been read yet.");
  // With one option there is nothing to open the sheet for.
  const one = card({ view: { kind: "options", options: [SUGGESTED[0]!] } });
  expect(labelled(one.tree, "Show more reply suggestions")).toHaveLength(0);
});

test("a failed read says so and offers Try again; an unsupported answer draws no card unless there is a real reply", () => {
  const failed = card({
    view: {
      kind: "unavailable",
      text: "Suggestions are not ready. Try again",
      retry: true,
    },
  });
  expect(text(failed.tree)).toContain("Suggestions are not ready. Try again");
  const retry = nodes(failed.tree, "Pressable").find((node) =>
    text(node).includes("Try again"),
  )!;
  call(retry, "onPress");
  expect(failed.calls).toEqual(["retry"]);
  const final = card({
    view: {
      kind: "unavailable",
      text: "This chat is not shared with this Space.",
      retry: false,
    },
  });
  expect(
    nodes(final.tree, "Pressable").some((node) => text(node) === "Try again"),
  ).toBe(false);
  expect(card({ view: { kind: "neutral" } }).tree).toBeNull();
  expect(
    card({
      view: { kind: "neutral" },
      replied: { name: "Daniel", text: "On it" },
    }).tree,
  ).not.toBeNull();
});

const entries = [
  {
    id: "a",
    text: "Clinic visit for Ah Ma at 11",
    owner: "yours",
    ownerId: null,
  },
  { id: "b", text: "Mei likes tea", owner: "shared", ownerId: "user-mei" },
];

function popover(count: number, list: readonly unknown[] = entries) {
  const calls: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(MemoryPopoverView, {
    entries: list,
    count,
    onOpenMemory: (id: string) => calls.push(`open:${id}`),
    onViewAll: () => calls.push("all"),
  });
  return { tree, calls };
}

test("one memory shows its text and owner chip, and opens its sources", () => {
  const { tree, calls } = popover(1, entries.slice(0, 1));
  expect(text(tree)).toBe("Clinic visit for Ah Ma at 11Yours");
  expect(text(tree)).not.toContain("View all");
  const [memory] = nodes(tree, "Pressable");
  call(memory!, "onPress");
  expect(calls).toEqual(["open:a"]);
});

test("several memories show the first in full, the second fading out, and a View all row", () => {
  const { tree, calls } = popover(5);
  const rows = nodes(tree, "Pressable");
  expect(rows).toHaveLength(3);
  expect(text(rows[0])).toBe("Clinic visit for Ah Ma at 11Yours");
  // The second is another member's, whose text the Space shares; it fades under a gradient.
  expect(text(rows[1])).toContain("Mei likes tea");
  expect(text(rows[1])).toContain("Shared");
  expect(styleOf(rows[1]!)).toMatchObject({ height: 44, overflow: "hidden" });
  expect(
    nodes(rows[1], "View").some((node) =>
      String(styleOf(node).experimental_backgroundImage).includes(
        "linear-gradient",
      ),
    ),
  ).toBe(true);
  expect(text(rows[2])).toBe("View all message memories…");
  expect(glyphs(rows[2])).toEqual(["forward"]);
  call(rows[1]!, "onPress");
  call(rows[2]!, "onPress");
  expect(calls).toEqual(["open:b", "all"]);
  // Every row is a button with a touch target of at least 44.
  for (const row of rows)
    expect(
      Number(styleOf(row).minHeight ?? styleOf(row).height),
    ).toBeGreaterThanOrEqual(44);
});

const record = (
  index: number,
  status: string,
  extra: r<Record<string, unknown>> = {},
) => ({
  key: `command-${String(index)}`,
  gap: 8,
  bubble: bubbleFixture({
    mine: true,
    text: `send ${String(index)}`,
    status:
      status === "sending" ? "sending" : status === "sent" ? "sent" : null,
  }),
  attachment: null,
  mark: status,
  retry: false,
  ...extra,
});

function sends(
  rows: readonly unknown[],
  extra: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(SendRows, {
    rows,
    hasOlder: false,
    onLoadOlder: () => calls.push("older"),
    onRetry: () => calls.push("retry"),
    ...extra,
  });
  return { tree, calls };
}

test("a send on its way shows the clock and a sent one the check, with nothing under the bubble", () => {
  const { tree } = sends([record(1, "sending"), record(2, "sent")]);
  expect(glyphs(tree)).toEqual(["clock", "check"]);
  expect(text(tree)).not.toContain("Not sent");
  expect(text(tree)).not.toContain("Couldn't send");
});

test("a send that did not go but can be tried again says 'Not sent ·' in red with a Retry button", () => {
  const { tree, calls } = sends([record(1, "not_sent", { retry: true })]);
  // The alert beside the bubble, no clock or check inside it.
  expect(glyphs(tree)).toEqual(["warning"]);
  expect(symbols(tree, "warning")[0]?.props.tintColor).toBe(
    env.theme.colors.error,
  );
  const texts = nodes(tree, "Text").map((node) => text(node));
  expect(texts).toContain("Not sent ·");
  const notSent = nodes(tree, "Text").find(
    (node) => text(node) === "Not sent ·",
  )!;
  expect(styleOf(notSent).color).toBe(env.theme.colors.error);
  const retry = nodes(tree, "Pressable").find(
    (node) => text(node) === "Retry",
  )!;
  expect(retry.props.accessibilityLabel).toBe("Retry sending: send 1");
  call(retry, "onPress");
  expect(calls).toEqual(["retry"]);
  // Its touch area is at least 44 pt wide and 44 pt tall.
  const slop = retry.props.hitSlop as { top: number; left: number };
  expect(24 + slop.top * 2).toBeGreaterThanOrEqual(44);
});

test("a send that cannot be tried again says 'Not sent' without a button", () => {
  const { tree } = sends([record(1, "not_sent")]);
  expect(nodes(tree, "Pressable").some((node) => text(node) === "Retry")).toBe(
    false,
  );
  expect(text(tree)).toContain("Not sent");
  expect(text(tree)).not.toContain("Not sent ·");
});

test("a send that is permanently not sent shows the Failed icon and 'Couldn't send' in red, with no Retry", () => {
  const { tree } = sends([record(1, "failed")]);
  expect(glyphs(tree)).toEqual(["warning"]);
  const line = nodes(tree, "Text").find(
    (node) => text(node) === "Couldn't send",
  )!;
  expect(styleOf(line).color).toBe(env.theme.colors.error);
  expect(nodes(tree, "Pressable").some((node) => text(node) === "Retry")).toBe(
    false,
  );
});

test("a send the source did not confirm says so quietly and is never retried", () => {
  const { tree } = sends([
    record(1, "unconfirmed", {
      bubble: bubbleFixture({ mine: true, status: "sent" }),
    }),
  ]);
  const line = nodes(tree, "Text").find(
    (node) => text(node) === "Sent, not confirmed",
  )!;
  expect(styleOf(line).color).not.toBe(env.theme.colors.error);
  expect(nodes(tree, "Pressable")).toHaveLength(1);
});

test("an attachment is named inside its bubble, and older sends can be read on request", () => {
  const withPhoto = sends([
    record(1, "sending", { attachment: "Photo: lunch.jpg" }),
  ]);
  expect(text(withPhoto.tree)).toContain("Photo: lunch.jpg");
  expect(glyphs(withPhoto.tree)).toContain("photo");
  const older = sends([], { hasOlder: true });
  const button = nodes(older.tree, "Pressable")[0]!;
  expect(text(button)).toBe("Older sent messages");
  call(button, "onPress");
  expect(older.calls).toEqual(["older"]);
  expect(
    draw(SendRows, {
      rows: [],
      hasOlder: false,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
    }),
  ).toBeNull();
});
