import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  accessibilityLabelOf,
  draw,
  env,
  loadSource,
  nodes,
  pressable,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The photo opening its viewer, and the viewer's screen (NU-08, ui.md 3.2):
// which kit parts each composes, with what it read, and what each control
// does. The kit's own tests pin how those parts look.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );

const HANDLE = `mxc://telephone.computer.local/${"a".repeat(48)}`;
const FILE = "file:///cache/a.jpg";

/** What the stand-in for a media read gives next, and what it was asked to read. */
const reading = {
  image: {} as Record<string, unknown>,
  asked: [] as { network: unknown; handle: string | null }[],
};
const shared: unknown[] = [];
const opened: unknown[] = [];

await mock.module(messenger("src/features/media/api.ts"), () => ({
  useMediaImage: (
    connection: r<{ network: string }> | null,
    handle: string | null,
  ) => {
    reading.asked.push({ network: connection?.network ?? null, handle });
    return reading.image;
  },
}));
await mock.module(messenger("src/features/connections/api.ts"), () => ({
  useLinkedAccounts: () => ({
    accounts: [{ connection: { network: "whatsapp" } }],
  }),
}));
await mock.module(messenger("src/features/media/open-attachment.ts"), () => ({
  shareAttachment: (state: unknown, options: unknown) => {
    shared.push({ state, options });
    return Promise.resolve();
  },
}));
await mock.module(messenger("src/features/media/attachment-opener.ts"), () => ({
  useAttachmentOpener: () => ({
    busy: false,
    open: (event: unknown) => opened.push(event),
  }),
}));

const TimelineMedia = await loadSource(
  "features/conversation/components/LoadedMedia.tsx",
  "TimelineMedia",
);
const MediaViewerScreen = await loadSource(
  "features/media/screens/MediaViewerScreen.tsx",
  "MediaViewerScreen",
);

const frame = {
  corners: { topLeft: 15, topRight: 15, bottomRight: 15, bottomLeft: 3 },
  pill: "08:46",
};
const connection = { network: "whatsapp" };

const ready = (over: r<Record<string, unknown>> = {}) => ({
  state: { kind: "ready", uri: FILE, mime: "image/jpeg" },
  uri: FILE,
  drawn: true,
  attempt: 0,
  onLoad: () => undefined,
  onError: () => undefined,
  ...over,
});

function reset(image: r<Record<string, unknown>>): void {
  reading.image = image;
  reading.asked.length = 0;
  shared.length = 0;
  opened.length = 0;
  env.native.routes.length = 0;
  env.native.params = {};
}

test("a photo in a message is read by its handle, and pressing it opens the photo viewer", () => {
  reset(ready());
  useThemeKind("ios-glass");
  const tree = draw(TimelineMedia, {
    connection,
    event: { media: HANDLE, mediaKind: "image", removed: false },
    frame,
  });
  expect(reading.asked).toEqual([{ network: "whatsapp", handle: HANDLE }]);
  const button = pressable(tree, "Open photo");
  (button.props.onPress as () => void)();
  expect(env.native.routes).toEqual(["push /media/photo"]);
});

test("a file, a video or a voice message is read when it is pressed, not before, and a message without an attachment or a removed one draws nothing", () => {
  reset(ready());
  useThemeKind("ios-glass");
  const event = { media: HANDLE, mediaKind: "voice", removed: false };
  const tree = draw(TimelineMedia, { connection, event, frame });
  expect(reading.asked).toEqual([]);
  expect(text(tree)).toBe("Voice message");
  (pressable(tree, "Open Voice message").props.onPress as () => void)();
  expect(opened).toEqual([event]);
  for (const bare of [
    { media: null, mediaKind: null, removed: false },
    { media: HANDLE, mediaKind: "image", removed: true },
  ])
    expect(draw(TimelineMedia, { connection, event: bare, frame })).toBeNull();
});

/** The bar items declared at one side of the native bar. */
function barButtons(tree: unknown, placement: string): Node[] {
  return nodes(
    nodes(tree, "Stack.Toolbar").find(
      (node) => node.props.placement === placement,
    ),
    "Stack.Toolbar.Button",
  );
}

const labels = (buttons: readonly Node[]) =>
  buttons.map((node: r<Node>) => accessibilityLabelOf(node));

function screen(image: r<Record<string, unknown>>, handle = HANDLE) {
  reset(image);
  env.native.params = { network: "whatsapp", handle };
  useThemeKind("ios-glass");
  return draw(MediaViewerScreen, {});
}

test("the viewer's bar has Close, which goes back, and Share once the photo is ready, which hands the file to the share sheet", () => {
  const tree = screen(ready());
  expect(labels(barButtons(tree, "left"))).toEqual(["Close"]);
  expect(labels(barButtons(tree, "right"))).toEqual(["Share"]);
  (barButtons(tree, "left")[0]!.props.onPress as () => void)();
  expect(env.native.routes).toEqual(["back"]);
  (barButtons(tree, "right")[0]!.props.onPress as () => void)();
  expect(shared).toEqual([
    {
      state: { kind: "ready", uri: FILE, mime: "image/jpeg" },
      options: { mediaName: null, mediaKind: "image" },
    },
  ]);
  // The photo is the kit's viewer, fitted to the screen.
  expect(nodes(tree, "Image")[0]?.props).toMatchObject({
    source: { uri: FILE, cacheKey: `${FILE}#0` },
    accessibilityLabel: "Photo",
  });
});

test("while the photo is read the viewer waits and offers no Share, and one that is not available says so", () => {
  const waiting = screen(
    ready({ state: { kind: "waiting" }, uri: null, drawn: false }),
  );
  expect(labels(barButtons(waiting, "left"))).toEqual(["Close"]);
  expect(barButtons(waiting, "right")).toHaveLength(0);
  expect(
    nodes(waiting, "View").some(
      (node) => node.props.accessibilityLabel === "Loading photo…",
    ),
  ).toBe(true);
  const gone = screen(
    ready({
      state: { kind: "unavailable", code: "too_large" },
      uri: null,
      drawn: false,
    }),
  );
  expect(text(gone)).toBe("Photo too large to show here");
  expect(barButtons(gone, "right")).toHaveLength(0);
  expect(nodes(gone, "Image")).toHaveLength(0);
});

test("a route with a handle or network that is not valid reads nothing", () => {
  screen(ready(), "not-a-handle");
  expect(reading.asked).toEqual([{ network: "whatsapp", handle: null }]);
  reset(ready());
  env.native.params = { network: "telegram", handle: HANDLE };
  draw(MediaViewerScreen, {});
  expect(reading.asked).toEqual([{ network: null, handle: HANDLE }]);
});
