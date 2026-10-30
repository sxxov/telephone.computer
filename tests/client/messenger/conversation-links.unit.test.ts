import { beforeEach, expect, test } from "bun:test";
import {
  bubbleFixture,
  bubbleSurface,
  call,
  draw,
  env,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { media, resetMedia } from "./media-native.support";
import { onAndroid, onIos } from "./native-conversation.support";
import { fileURLToPath } from "node:url";

const Bubble = await loadSource(
  "features/conversation/components/Bubble.tsx",
  "Bubble",
);
const MessageMedia = await loadSource(
  "features/conversation/components/MessageMedia.tsx",
  "MessageMedia",
);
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

const frame = {
  corners: { topLeft: 15, topRight: 15, bottomRight: 15, bottomLeft: 3 },
  pill: "08:46",
};
const image = (overrides: r<Record<string, unknown>> = {}) => ({
  state: { kind: "waiting" },
  uri: null,
  drawn: false,
  attempt: 0,
  onLoad: () => undefined,
  onError: () => undefined,
  ...overrides,
});

// Links, phone numbers, email addresses and dates in a bubble's text are
// tappable and open the system's own handler (NU-08).

const SENT = new Date(2026, 9, 17, 8, 0).getTime();
const withLinks = (over: r<Record<string, unknown>> = {}) =>
  bubbleFixture({
    text: "Menu https://example.com/menu, call 012-345 6789 on 17 Oct",
    sentAt: SENT,
    ...over,
  });

beforeEach(() => {
  onIos();
  resetMedia();
  env.native.opened.length = 0;
  env.native.reported.length = 0;
  env.native.open = () => Promise.resolve(true);
});

/** The links a bubble draws: nested text that is a link to a screen reader. */
const links = (tree: unknown): Node[] =>
  nodes(tree, "Text").filter((node) => node.props.accessibilityRole === "link");

test("a link in a bubble is underlined in the text's own colour, is a link to a screen reader, and opens in the system when tapped", () => {
  useThemeKind("ios-glass");
  const tree = draw(Bubble, { view: withLinks(), media: null, sparkle: null });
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
  // The text keeps its colour (an accent link would vanish on the user's own accent bubble); it is the underline that marks a link.
  expect(styleOf(found[0]!)).toEqual({ textDecorationLine: "underline" });
  const mine = links(
    draw(Bubble, {
      view: withLinks({ mine: true, status: "sent" }),
      media: null,
      sparkle: null,
    }),
  );
  expect(styleOf(mine[0]!).color).toBeUndefined();
  for (const link of found) call(link, "onPress");
  // Opened as the system takes them: the page, a call, and Calendar on iOS.
  expect(env.native.opened).toEqual([
    "https://example.com/menu",
    "tel:0123456789",
    `calshow:${String((new Date(2026, 9, 17).getTime() - Date.UTC(2001, 0, 1)) / 1000)}`,
  ]);
  // The whole text is still one string to a plain reader.
  expect(text(tree)).toContain("Menu https://example.com/menu, call");
});

test("a date opens Calendar through the calendar provider on Android", () => {
  useThemeKind("android");
  onAndroid();
  const [, , date] = links(
    draw(Bubble, { view: withLinks(), media: null, sparkle: null }),
  );
  call(date!, "onPress");
  expect(env.native.opened).toEqual([
    `content://com.android.calendar/time/${String(new Date(2026, 9, 17).getTime())}`,
  ]);
  onIos();
  useThemeKind("ios-glass");
});

test("a link that no app opens tells the person in the app's dialog, and reports the failure without the link", async () => {
  useThemeKind("ios-glass");
  const told: string[] = [];
  const stop = dialogSlot.subscribe((request) => {
    if (request !== null) told.push(`${request.title}: ${request.message}`);
  });
  env.native.open = () => Promise.reject(new Error("Unable to open URL"));
  const [web, phone] = links(
    draw(Bubble, { view: withLinks(), media: null, sparkle: null }),
  );
  call(web!, "onPress");
  call(phone!, "onPress");
  await new Promise((resolve) => setTimeout(resolve));
  stop();
  dialogSlot.clear();
  expect(told).toEqual([
    "Can't open this: No app on this phone can open this link.",
    "Can't open this: This phone can't make calls.",
  ]);
  expect(media.alerts).toEqual([]);
  expect(env.native.reported).toHaveLength(2);
});

test("a message with no links, and a removed one, draw their text alone", () => {
  useThemeKind("ios-glass");
  const plain = draw(Bubble, {
    view: bubbleFixture(),
    media: null,
    sparkle: null,
  });
  expect(links(plain)).toHaveLength(0);
  // The text is the one child of its Text, as before links, set as it is (a message's words are tied by nothing, N7).
  // The time's room is laid inline after it (the second child of a fragment).
  const children = nodes(plain, "Text")[0]?.props.children as
    { props: { children: unknown[] } } | undefined;
  expect(children?.props.children[0]).toBe("Lunch at 12, bring the durian");
  const removed = draw(Bubble, {
    view: withLinks({
      removed: true,
      text: "Deleted https://example.com/menu",
    }),
    media: null,
    sparkle: null,
  });
  expect(links(removed)).toHaveLength(0);
});

test("the links are actions of the bubble for a screen reader, after the message's options on Android", () => {
  useThemeKind("android");
  onAndroid();
  let pressed = 0;
  const bubble = bubbleSurface(
    draw(Bubble, {
      view: withLinks(),
      media: null,
      sparkle: null,
      onLongPress: () => {
        pressed += 1;
      },
    }),
  );
  expect(bubble.props.accessibilityActions).toEqual([
    { name: "longpress", label: "Message options" },
    { name: "link-0", label: "Open https://example.com/menu" },
    { name: "link-1", label: "Call 012-345 6789" },
    { name: "link-2", label: "Show 17 Oct in Calendar" },
  ]);
  call(bubble, "onAccessibilityAction", {
    nativeEvent: { actionName: "link-1" },
  });
  call(bubble, "onAccessibilityAction", {
    nativeEvent: { actionName: "link-9" },
  });
  call(bubble, "onAccessibilityAction", {
    nativeEvent: { actionName: "other" },
  });
  expect(env.native.opened).toEqual(["tel:0123456789"]);
  expect(pressed).toBe(0);
  call(bubble, "onAccessibilityAction", {
    nativeEvent: { actionName: "longpress" },
  });
  expect(pressed).toBe(1);
  // On iOS the context menu owns the long press: the bubble offers its links alone, and has no long press.
  useThemeKind("ios-glass");
  onIos();
  const iosBubble = bubbleSurface(
    draw(Bubble, {
      view: withLinks(),
      media: null,
      sparkle: null,
      onLongPress: () => {
        pressed += 1;
      },
    }),
  );
  expect(iosBubble.props.accessibilityActions).toEqual([
    { name: "link-0", label: "Open https://example.com/menu" },
    { name: "link-1", label: "Call 012-345 6789" },
    { name: "link-2", label: "Show 17 Oct in Calendar" },
  ]);
  expect(iosBubble.props.onLongPress).toBeUndefined();
  expect(pressed).toBe(1);
});

test("a long press gives a haptic on Android, from the bubble and from a link in it, and iOS leaves it to the system's menu", () => {
  let pressed = 0;
  const onLongPress = () => {
    pressed += 1;
  };
  useThemeKind("android");
  onAndroid();
  const tree = draw(Bubble, {
    view: withLinks(),
    media: null,
    sparkle: null,
    onLongPress,
  });
  call(bubbleSurface(tree), "onLongPress");
  expect(media.haptics).toEqual(["long-press"]);
  call(links(tree)[0]!, "onLongPress");
  expect(media.haptics).toEqual(["long-press", "long-press"]);
  expect(pressed).toBe(2);
  // A screen reader's action is not a long press.
  call(bubbleSurface(tree), "onAccessibilityAction", {
    nativeEvent: { actionName: "longpress" },
  });
  expect(media.haptics).toHaveLength(2);
  expect(pressed).toBe(3);
  useThemeKind("ios-glass");
  onIos();
  const ios = draw(Bubble, {
    view: withLinks(),
    media: null,
    sparkle: null,
    onLongPress,
  });
  // The bubble has no long press of its own on iOS, and nor does a link in it.
  expect(bubbleSurface(ios).props.onLongPress).toBeUndefined();
  expect(links(ios).every((link) => link.props.onLongPress === undefined)).toBe(
    true,
  );
  expect(media.haptics).toHaveLength(2);
});

test("a photo that has drawn opens the viewer when tapped, and one that has not drawn or failed is not a button", () => {
  useThemeKind("ios-glass");
  const ready = {
    state: { kind: "ready", uri: "file:///cache/a.jpg", mime: "image/jpeg" },
    uri: "file:///cache/a.jpg",
    drawn: true,
  };
  let opened = 0;
  const onOpen = () => {
    opened += 1;
  };
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const tree = draw(MessageMedia, {
      kind: "image",
      image: image(ready),
      frame,
      onOpen,
    });
    const [button] = nodes(tree, "Pressable");
    expect(button?.props.accessibilityLabel).toBe("Open photo");
    call(button!, "onPress");
  }
  expect(opened).toBe(2);
  useThemeKind("ios-glass");
  for (const unready of [
    image(),
    image({ state: { kind: "unavailable", code: "gone" } }),
  ])
    expect(
      nodes(
        draw(MessageMedia, { kind: "image", image: unready, frame, onOpen }),
        "Pressable",
      ),
    ).toHaveLength(0);
  // No handler, no button: the photo is only shown.
  expect(
    nodes(
      draw(MessageMedia, { kind: "image", image: image(ready), frame }),
      "Pressable",
    ),
  ).toHaveLength(0);
});

test("a file, a video or a voice message is a button that opens it, says so while it is on its way, and has a touch area of the platform's size", () => {
  useThemeKind("ios-glass");
  let opened = 0;
  const onOpen = () => {
    opened += 1;
  };
  const file = draw(MessageMedia, { kind: "file", image: null, frame, onOpen });
  const [button] = nodes(file, "Pressable");
  expect(button?.props).toMatchObject({
    accessibilityLabel: "Open File",
    disabled: false,
  });
  expect(text(file)).toBe("File");
  call(button!, "onPress");
  expect(opened).toBe(1);
  expect(
    nodes(button, "View").some(
      (node) => (styleOf(node).minHeight as number) >= env.theme.size.hit,
    ),
  ).toBe(true);
  const busy = draw(MessageMedia, {
    kind: "voice",
    image: null,
    frame,
    onOpen,
    busy: true,
  });
  expect(text(busy)).toBe("Opening…");
  expect(nodes(busy, "Pressable")[0]?.props).toMatchObject({
    accessibilityLabel: "Open Voice message",
    accessibilityState: { busy: true },
    disabled: true,
  });
  // Without a handler it is only named, as before.
  expect(
    nodes(
      draw(MessageMedia, { kind: "video", image: null, frame }),
      "Pressable",
    ),
  ).toHaveLength(0);
});
