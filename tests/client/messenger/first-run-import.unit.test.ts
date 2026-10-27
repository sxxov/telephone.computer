import type { SetupFact } from "@common/contracts/native/setup";
import { expect, test } from "bun:test";
import { counts, fact, importsOf } from "./first-run-ui.support";
import {
  draw,
  env,
  everyNode,
  loadSource,
  nodes,
  pressable,
  styleOf,
  symbols,
  text as drawnText,
  useThemeKind,
  type Node,
} from "./ui.support";

/** The words a tree says, with the no-break spaces that tie the last words of a row's supporting text read as spaces (AD3-3). */
const text = (tree: Parameters<typeof drawnText>[0]) =>
  drawnText(tree).replaceAll("\u00A0", " ");

// FTUE08, "Importing Chats" (C131, NU-12): the import onto the phone of each
// linked app, drawn in each phase, past its budget and before it is known.

const ImportingPage = await loadSource(
  "features/sync/components/ImportingPage.tsx",
  "ImportingPage",
);

const noop = () => undefined;
const call = (node: r<Node> | undefined) =>
  (node?.props.onPress as () => void)();

/** The title a page gives the native bar. */
const titleOf = (tree: unknown) =>
  (nodes(tree, "Stack.Screen")[0]?.props.options as { title: string }).title;

const WAITING = fact("history_received", "working", {
  code: "waiting_for_phone",
});
const RECEIVING = fact("history_received", "working", {
  code: "receiving",
  counts: counts(312, 120, 4300),
});
const CREATING = fact("history_received", "working", {
  code: "creating_chats",
  counts: counts(312, 300, 41_000),
});
const DONE = fact("history_received", "done", {
  counts: counts(312, 312, 50_000),
});
/** One linked WhatsApp whose history fact is this one. */
const importing = (history: r<SetupFact>) =>
  importsOf([fact("chat_app_linked", "done"), history]);

function importPage(imports: unknown) {
  return draw(ImportingPage, { imports, onContinue: noop, onLinkApp: noop });
}

test("each phase of the import is drawn with its words and counts, in a native bar that is indeterminate until chats arrive, and it never mentions a Space or the server", () => {
  useThemeKind("ios");
  const waiting = importPage(importing(WAITING));
  expect(titleOf(waiting)).toBe("Importing Chats");
  expect(text(waiting)).toContain("WhatsApp");
  expect(text(waiting)).toContain("Waiting for your phone");
  expect("value" in (nodes(waiting, "ProgressView")[0]?.props ?? {})).toBe(
    false,
  );
  expect(text(waiting)).not.toContain("received");
  const receiving = importPage(importing(RECEIVING));
  expect(text(receiving)).toContain("Receiving chats · 38%");
  // The counts as the owner asked for them (C137): n messages · n/n chats.
  expect(text(receiving)).toContain("4,300 messages · 120/312 chats");
  // The native bar holds the share in whole percent, as its words say it.
  expect(nodes(receiving, "ProgressView")[0]?.props.value).toBeCloseTo(0.38, 6);
  const creating = importPage(importing(CREATING));
  expect(text(creating)).toContain("Creating chats · 96%");
  const done = importPage(importing(DONE));
  expect(titleOf(done)).toBe("History Imported");
  expect(text(done)).toContain("Everything we found is imported.");
  // An imported app says so at its row's end, with its counts under its name, and no bar left (AD0-77).
  expect(text(done)).toContain("Imported");
  expect(text(done)).toContain("50,000 messages · 312/312 chats");
  expect(nodes(done, "ProgressView")).toHaveLength(0);
  expect(pressable(done, "Done")).toBeDefined();
  for (const tree of [waiting, receiving, creating, done])
    expect(text(tree)).not.toMatch(/Space|server/u);
  expect(pressable(waiting, "Continue")).toBeDefined();
});

test("the app is drawn with its own logo, and the words sit where the earlier pages put theirs: the intro under the bar and the note as a form footer", () => {
  useThemeKind("android");
  const tree = importPage(importing(RECEIVING));
  // WhatsApp's logo is vector art (C137), not a generic glyph in a tile.
  expect(nodes(tree, "Svg").length).toBeGreaterThan(0);
  expect(symbols(tree, "whatsapp")).toHaveLength(0);
  // The page's own words come first, under its large title; each app follows with its bar, then the footnote.
  const page = text(tree);
  expect(page.indexOf("Importing Chats")).toBeLessThan(
    page.indexOf("Newest chats first."),
  );
  expect(page.indexOf("Newest chats first.")).toBeLessThan(
    page.indexOf("WhatsApp"),
  );
  expect(page.indexOf("4,300 messages")).toBeLessThan(
    page.indexOf("Your chats are read on this phone."),
  );
});

test("an import stuck past its budget replaces its bar with the reason and the fix, and one app's trouble leaves the others' bars alone", () => {
  useThemeKind("ios");
  const stuck = fact("history_received", "failing", {
    code: "receiving",
    stuck: true,
    counts: counts(312, 120, 4300),
  });
  const tree = importPage(
    importsOf(
      [fact("chat_app_linked", "done"), stuck],
      [fact("chat_app_linked", "done"), RECEIVING],
    ),
  );
  expect(text(tree)).toContain("Importing hit a problem");
  expect(text(tree)).toContain(
    "Keep WhatsApp open on your phone and connected",
  );
  // WhatsApp has no bar; Instagram, which is fine, has its own.
  expect(nodes(tree, "ProgressView")).toHaveLength(1);
  const needsYou = importPage(
    importsOf([
      fact("chat_app_linked", "done"),
      fact("history_received", "needs_user"),
    ]),
  );
  expect(text(needsYou)).toContain("WhatsApp is not connected");
  expect(text(needsYou)).toContain("Link WhatsApp again");
  expect(nodes(needsYou, "ProgressView")).toHaveLength(0);
});

test("before the checklists are read the page waits on the system spinner; with no app linked it says so and offers to link one", () => {
  useThemeKind("ios");
  const reading = importPage({
    ...importsOf(),
    ready: false,
  });
  expect(text(reading)).toContain("Checking your chat apps…");
  expect(nodes(reading, "ProgressView")).toHaveLength(1);
  const linked: string[] = [];
  const none = draw(ImportingPage, {
    imports: { ...importsOf(), ready: true },
    onContinue: noop,
    onLinkApp: () => linked.push("link"),
  });
  expect(text(none)).toContain("No chat app is linked yet");
  call(pressable(none, "Link a chat app"));
  expect(linked).toEqual(["link"]);
  // An app that is linked never offers it.
  expect(() =>
    pressable(importPage(importing(RECEIVING)), "Link a chat app"),
  ).toThrow();
});

test("on both platforms the apps are one group of rows, as Link Your Chat Apps has them: each app's phase and counts under its name, the bar at its end while it runs (AD0-77)", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const tree = importPage(
      importsOf(
        [fact("chat_app_linked", "done"), RECEIVING],
        [fact("chat_app_linked", "done"), DONE],
      ),
    );
    const page = text(tree);
    // One row each: the running one with its phase over its counts, the done one with its counts and "Imported".
    expect(page.indexOf("WhatsApp")).toBeLessThan(
      page.indexOf("Receiving chats · 38%"),
    );
    expect(page.indexOf("Receiving chats · 38%")).toBeLessThan(
      page.indexOf("4,300 messages · 120/312 chats"),
    );
    expect(page).toContain("50,000 messages · 312/312 chats");
    expect(page).toContain("Imported");
    // The running row's end is the native bar (SwiftUI's, or Compose's linear indicator); the done one has none.
    expect(
      nodes(tree, kind === "ios" ? "ProgressView" : "LinearProgress"),
    ).toHaveLength(1);
  }
});
