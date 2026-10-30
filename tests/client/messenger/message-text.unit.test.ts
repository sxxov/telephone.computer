import { beforeEach, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { messageParts } from "../../../packages/client/messenger/src/features/conversation/message-links";
import {
  draw,
  env,
  loadSource,
  mount,
  nodes,
  styleOf,
  text,
  textAncestor,
  useThemeKind,
  type Node,
} from "./ui.support";

// A message's words with their links (NU-08, DC-36): the kit's Text and
// LinkText in the colour of the words around them, what a screen reader says
// of each link, what a tap and a long press do, and the screen that selects
// the words. How a bubble holds them is the conversation tests'.

const MessageText = await loadSource(
  "features/conversation/components/MessageText.tsx",
  "MessageText",
);
const SelectableText = await loadSource(
  "features/conversation/components/SelectableText.tsx",
  "SelectableText",
);
const { openMessageLink } = (await import(
  fileURLToPath(
    new URL(
      "../../../packages/client/messenger/src/features/conversation/open-link.ts",
      import.meta.url,
    ),
  )
)) as {
  openMessageLink: (target: r<{ kind: string; href: string }>) => Promise<void>;
};
const { dialogSlot } = (await import(
  fileURLToPath(
    new URL(
      "../../../packages/client/messenger/src/ui/overlays/dialogs.ts",
      import.meta.url,
    ),
  )
)) as {
  dialogSlot: {
    subscribe: (
      listener: (
        request: r<{ title: string; message?: string }> | null,
      ) => void,
    ) => () => void;
    clear: () => void;
  };
};

const SENT = new Date(2026, 9, 17, 8, 0).getTime();
const WORDS = "Menu https://example.com/menu, call 012-345 6789 on 17 Oct";
const parts = messageParts(WORDS, SENT);

/** Draws as the words inside a `Text` are: links see the text around them. */
function words(props: r<Record<string, unknown>>) {
  textAncestor._currentValue = true;
  try {
    return draw(MessageText, {
      parts,
      tone: "default",
      onOpen: () => undefined,
      ...props,
    });
  } finally {
    textAncestor._currentValue = false;
  }
}

const links = (tree: unknown): Node[] =>
  nodes(tree, "Text").filter((node) => node.props.accessibilityRole === "link");

beforeEach(() => {
  env.native.opened.length = 0;
  env.native.reported.length = 0;
  env.native.open = () => Promise.resolve(true);
  useThemeKind("ios");
  env.system.os = "ios";
});

test("each link is a link to a screen reader that says what it does, in the words around it, underlined", () => {
  const tree = words({});
  const found = links(tree);
  expect(found.map((link) => text(link))).toEqual([
    "https://example.com/menu",
    "012-345 6789",
    "17 Oct",
  ]);
  expect(found.map((link) => link.props.accessibilityLabel)).toEqual([
    "Open https://example.com/menu",
    "Call 012-345 6789",
    "Show 17 Oct in Calendar",
  ]);
  // The link keeps the colour of its words; it is the underline that marks it (an accent link would vanish on the user's own accent bubble).
  for (const link of found)
    expect(styleOf(link)).toEqual({ textDecorationLine: "underline" });
  // The whole text is still one string to a plain reader.
  expect(text(tree)).toContain("Menu https://example.com/menu, call");
});

test("the words take the tone of their bubble: default for someone else's, onAccent for the person's own, secondary for a removed message", () => {
  const tones = {
    default: env.theme.color.text.primary,
    onAccent: env.theme.color.text.onAccent,
    secondary: env.theme.color.text.secondary,
  };
  for (const [tone, colour] of Object.entries(tones)) {
    const [outer] = nodes(words({ tone }), "Text");
    expect(styleOf(outer!).color).toBe(colour);
  }
});

test("a tap opens the link's target, a long press on a link is the bubble's long press, and a held link shows the pressed highlight", () => {
  const log: string[] = [];
  const props = {
    parts,
    tone: "default",
    onOpen: (target: r<{ kind: string }>) => log.push(`open ${target.kind}`),
    onLongPress: () => log.push("long press"),
  };
  // The links see the text around them for as long as the words are mounted.
  textAncestor._currentValue = true;
  try {
    const shown = mount(MessageText, props);
    const [web, phone, date] = links(shown.tree);
    (web?.props.onPress as () => void)();
    (phone?.props.onPress as () => void)();
    (date?.props.onPress as () => void)();
    (web?.props.onLongPress as () => void)();
    expect(log).toEqual(["open url", "open phone", "open date", "long press"]);
    expect(styleOf(links(shown.tree)[0]!).backgroundColor).toBeUndefined();
    (web?.props.onPressIn as () => void)();
    shown.update(props);
    expect(styleOf(links(shown.tree)[0]!).backgroundColor).toBe(
      env.theme.color.state.pressed,
    );
    (links(shown.tree)[0]?.props.onPressOut as () => void)();
    shown.update(props);
    expect(styleOf(links(shown.tree)[0]!).backgroundColor).toBeUndefined();
    shown.unmount();
  } finally {
    textAncestor._currentValue = false;
  }
});

test("a message with no link is its text alone, and `selectable` lets the person select it", () => {
  const plain = words({ parts: messageParts("Lunch at 12", SENT) });
  expect(links(plain)).toHaveLength(0);
  // The words are one child of their Text, set as they are: a message's words are tied and balanced by nothing, so their first wrap is the final one (N7).
  expect(nodes(plain, "Text")[0]?.props.children).toBe("Lunch at 12");
  expect(nodes(plain, "Text")[0]?.props.selectable).toBeUndefined();
  const chosen = words({ selectable: true });
  expect(nodes(chosen, "Text")[0]?.props.selectable).toBe(true);
});

test("Select shows the message as selectable text in the page's margins, with its links still tappable", () => {
  const tree = (() => {
    textAncestor._currentValue = true;
    try {
      return draw(SelectableText, { text: WORDS, sentAt: SENT });
    } finally {
      textAncestor._currentValue = false;
    }
  })();
  const [outer] = nodes(tree, "Text");
  expect(outer?.props.selectable).toBe(true);
  expect(text(outer!)).toBe(WORDS);
  const found = links(tree);
  expect(found).toHaveLength(3);
  (found[1]?.props.onPress as () => void)();
  expect(env.native.opened).toEqual(["tel:0123456789"]);
});

test("a link that no app opens tells the person in the app's dialog, and reports the failure without the link", async () => {
  const told: string[] = [];
  const stop = dialogSlot.subscribe((request) => {
    if (request !== null) told.push(`${request.title}: ${request.message}`);
  });
  env.native.open = () => Promise.reject(new Error("Unable to open URL"));
  const target = (kind: string) => ({ kind, href: "https://example.com" });
  await openMessageLink(target("url"));
  await openMessageLink(target("phone"));
  stop();
  dialogSlot.clear();
  expect(told).toEqual([
    "Can't open this: No app on this phone can open this link.",
    "Can't open this: This phone can't make calls.",
  ]);
  expect(env.native.reported).toHaveLength(2);
});

test("words that end in Chinese are drawn with their last three characters joined, so none is alone on a bubble's last line; words the person selects are theirs as they are (AD1-10)", () => {
  const joiner = "⁠";
  const sentence = "明天的会议几点开始?";
  const plain = [{ kind: "text" as const, text: sentence }];
  const drawn = (props: r<Record<string, unknown>>) =>
    text(words({ parts: plain, ...props }));
  expect(drawn({})).toBe(`明天的会议几点${["开", "始", "?"].join(joiner)}`);
  expect(drawn({ selectable: true })).toBe(sentence);
  // Words in other scripts are not touched, links or not.
  expect(text(words({}))).toBe(WORDS);
});
