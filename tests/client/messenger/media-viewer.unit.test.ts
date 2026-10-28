import { expect, test } from "bun:test";
import {
  AT_REST,
  ZOOM,
  closes,
  doubleTapped,
  dragged,
  pinched,
  pullCloses,
  type Placement,
} from "../../../packages/client/messenger/src/ui/domain/conversation/mediaZoom";
import { actionRoute } from "../../../packages/client/messenger/src/features/conversation/routes";
import {
  call,
  draw,
  env,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
} from "./conversation.support";
import { loadModule, media, resetMedia } from "./media-native.support";
import type * as Symbols from "../../../packages/client/messenger/src/ui/symbols";
import type * as Labels from "../../../packages/client/messenger/src/features/media/labels";
import type * as GalleryOpen from "../../../packages/client/messenger/src/features/media/gallery-opening";
import { message } from "./read-model.support";
import { mount } from "./ui.support";

const { openGalleryItem } = await loadModule<typeof GalleryOpen>(
  "features/media/gallery-opening.ts",
);
const { BAR_SYMBOLS } = await loadModule<typeof Symbols>("ui/symbols.ts");
const { photoFailure } = await loadModule<typeof Labels>(
  "features/media/labels.ts",
);
const MediaZoomIos = await loadSource(
  "ui/domain/conversation/MediaZoomIos.tsx",
  "MediaZoomIos",
);
const MediaZoomAndroid = await loadSource(
  "ui/domain/conversation/MediaZoomAndroid.tsx",
  "MediaZoomAndroid",
);
const MediaViewer = await loadSource(
  "ui/domain/conversation/MediaViewer.tsx",
  "MediaViewer",
);

// The full-screen photo viewer (NU-08): pinch to zoom, a pull down to close,
// a double tap, and the screens around it.

const SIZE = { width: 400, height: 800 };

test("a pinch scales the photo from where it was by how far the fingers spread, within the zoom limits", () => {
  expect(pinched(AT_REST, { began: 100, now: 200 }, SIZE).scale).toBe(2);
  expect(
    pinched({ scale: 2, x: 0, y: 0 }, { began: 200, now: 100 }, SIZE).scale,
  ).toBe(1);
  // Never smaller than the photo fits, never more than the most.
  expect(pinched(AT_REST, { began: 100, now: 50 }, SIZE).scale).toBe(ZOOM.min);
  expect(pinched(AT_REST, { began: 100, now: 1000 }, SIZE).scale).toBe(
    ZOOM.max,
  );
  // Fingers that began on the same spot say nothing.
  expect(pinched(AT_REST, { began: 0, now: 100 }, SIZE)).toEqual(AT_REST);
});

test("a zoomed photo is moved by a drag but never past its own edges, and a photo at rest does not move", () => {
  const zoomed: Placement = { scale: 2, x: 0, y: 0 };
  // At 2x the photo is twice the room, so each edge may be 200 and 400 points from the centre.
  expect(dragged(zoomed, { dx: 50, dy: -30 }, SIZE)).toEqual({
    scale: 2,
    x: 50,
    y: -30,
  });
  expect(dragged(zoomed, { dx: 900, dy: -900 }, SIZE)).toEqual({
    scale: 2,
    x: 200,
    y: -400,
  });
  expect(dragged({ scale: 2, x: 150, y: 0 }, { dx: 100, dy: 0 }, SIZE).x).toBe(
    200,
  );
  expect(dragged(AT_REST, { dx: 50, dy: 50 }, SIZE)).toEqual(AT_REST);
  // Zooming out pulls a photo that was moved back inside the edges of the smaller one.
  expect(
    pinched({ scale: 3, x: 400, y: 0 }, { began: 300, now: 150 }, SIZE),
  ).toEqual({
    scale: 1.5,
    x: 100,
    y: 0,
  });
});

test("a double tap zooms in, and back out when already zoomed", () => {
  expect(doubleTapped(AT_REST)).toEqual({ scale: ZOOM.doubleTap, x: 0, y: 0 });
  expect(doubleTapped({ scale: 3, x: 40, y: 40 })).toEqual(AT_REST);
});

test("only a photo at rest closes, by a pull down that is far enough or fast enough", () => {
  expect(closes(AT_REST, { dy: 121, vy: 0 })).toBe(true);
  expect(closes(AT_REST, { dy: 120, vy: 0 })).toBe(false);
  expect(closes(AT_REST, { dy: 30, vy: 1.3 })).toBe(true);
  // A fast flick up, or a zoomed photo, does not close.
  expect(closes(AT_REST, { dy: -300, vy: 3 })).toBe(false);
  expect(closes({ scale: 2, x: 0, y: 0 }, { dy: 500, vy: 3 })).toBe(false);
  // On iOS the scroll view's overscroll past the top is the pull.
  expect(pullCloses({ offsetY: -120, zoomScale: 1 })).toBe(true);
  expect(pullCloses({ offsetY: -40, zoomScale: 1 })).toBe(false);
  expect(pullCloses({ offsetY: -120, zoomScale: 2 })).toBe(false);
  expect(pullCloses({ offsetY: 30, zoomScale: 1 })).toBe(false);
});

test("iOS zooms with the system's scroll view, and a pull down at rest closes the viewer", () => {
  useThemeKind("ios-glass");
  let closed = 0;
  const tree = draw(MediaZoomIos, {
    size: SIZE,
    onClose: () => {
      closed += 1;
    },
    children: null,
  });
  const [scroll] = nodes(tree, "ScrollView");
  expect(scroll?.props).toMatchObject({
    minimumZoomScale: 1,
    maximumZoomScale: 4,
    bouncesZoom: true,
    centerContent: true,
    alwaysBounceVertical: true,
    showsVerticalScrollIndicator: false,
    contentContainerStyle: SIZE,
  });
  const drag = (offsetY: number, zoomScale: number) =>
    call(scroll!, "onScrollEndDrag", {
      nativeEvent: { contentOffset: { x: 0, y: offsetY }, zoomScale },
    });
  drag(-30, 1);
  drag(-200, 3);
  expect(closed).toBe(0);
  drag(-200, 1);
  expect(closed).toBe(1);
});

/** The viewer's gestures as the gesture handler was given them, and a way to read where they put the photo. */
function androidViewer() {
  useThemeKind("android");
  resetMedia();
  let closed = 0;
  const props = {
    size: SIZE,
    onClose: () => {
      closed += 1;
    },
    children: null,
  };
  const viewer = mount(MediaZoomAndroid, props);
  const detector = nodes(viewer.tree, "GestureDetector")[0];
  type Callbacks = Record<string, (event?: unknown) => void>;
  const gesture = detector?.props.gesture as {
    kind: string;
    gestures: [
      { kind: string; config: Callbacks & { numberOfTaps?: number } },
      { kind: string; gestures: { kind: string; config: Callbacks }[] },
    ];
  };
  const [tap, both] = gesture.gestures;
  const [pinch, pan] = both.gestures;
  return {
    gesture,
    tap,
    both,
    pinch: pinch?.config as Callbacks,
    pan: pan?.config as Callbacks,
    closed: () => closed,
    /** The photo's transform after the callbacks so far. */
    placed() {
      viewer.update(props);
      const [view] = nodes(viewer.tree, "Animated.View");
      const transform = styleOf(view!).transform as Record<string, number>[];
      return {
        x: transform[0]?.translateX,
        y: transform[1]?.translateY,
        scale: transform[2]?.scale,
      };
    },
    view: () => nodes(viewer.tree, "Animated.View")[0],
    root: () => nodes(viewer.tree, "GestureHandlerRootView")[0],
  };
}

test("Android moves the photo with the gesture handler and Reanimated: a double tap, or a pinch with a drag, over the picture the size of the screen", () => {
  const viewer = androidViewer();
  expect(viewer.gesture.kind).toBe("exclusive");
  expect(viewer.tap.kind).toBe("tap");
  expect(viewer.tap.config.numberOfTaps).toBe(2);
  expect(viewer.both.kind).toBe("simultaneous");
  expect(viewer.both.gestures.map((one) => one.kind)).toEqual(["pinch", "pan"]);
  expect(styleOf(viewer.root()!)).toMatchObject(SIZE);
  expect(styleOf(viewer.view()!)).toMatchObject(SIZE);
  expect(viewer.placed()).toEqual({ x: 0, y: 0, scale: 1 });
  useThemeKind("ios-glass");
});

test("a pinch scales the photo by how far the fingers have spread since it began, within the zoom limits, and a second pinch carries on from the scale it left", () => {
  const viewer = androidViewer();
  viewer.pinch.onBegin?.();
  viewer.pinch.onUpdate?.({ scale: 2 });
  expect(viewer.placed().scale).toBe(2);
  viewer.pinch.onUpdate?.({ scale: 9 });
  expect(viewer.placed().scale).toBe(ZOOM.max);
  viewer.pinch.onUpdate?.({ scale: 0.1 });
  expect(viewer.placed().scale).toBe(ZOOM.min);
  viewer.pinch.onUpdate?.({ scale: 2 });
  viewer.pinch.onBegin?.();
  viewer.pinch.onUpdate?.({ scale: 1.5 });
  expect(viewer.placed().scale).toBe(3);
  useThemeKind("ios-glass");
});

test("a drag moves a zoomed photo from where it was, never past its edges", () => {
  const viewer = androidViewer();
  viewer.pinch.onBegin?.();
  viewer.pinch.onUpdate?.({ scale: 2 });
  viewer.pan.onBegin?.();
  viewer.pan.onUpdate?.({
    numberOfPointers: 1,
    translationX: 50,
    translationY: -30,
  });
  expect(viewer.placed()).toEqual({ x: 50, y: -30, scale: 2 });
  viewer.pan.onUpdate?.({
    numberOfPointers: 1,
    translationX: 900,
    translationY: -900,
  });
  expect(viewer.placed()).toEqual({ x: 200, y: -400, scale: 2 });
  // Let go: a zoomed photo stays where it is, and closes nothing.
  viewer.pan.onDeactivate?.({
    canceled: false,
    translationX: 900,
    translationY: 900,
    velocityY: 5000,
  });
  expect(viewer.closed()).toBe(0);
  expect(media.springs).toEqual([]);
  // The next drag begins from there.
  viewer.pan.onBegin?.();
  viewer.pan.onUpdate?.({
    numberOfPointers: 1,
    translationX: -100,
    translationY: 0,
  });
  expect(viewer.placed().x).toBe(100);
  useThemeKind("ios-glass");
});

test("a photo at rest follows one finger down, closes when pulled far or fast enough, and springs back otherwise", () => {
  const viewer = androidViewer();
  viewer.pan.onBegin?.();
  viewer.pan.onUpdate?.({
    numberOfPointers: 1,
    translationX: 30,
    translationY: 60,
  });
  expect(viewer.placed()).toEqual({ x: 0, y: 60, scale: 1 });
  // Up is nowhere, and a second finger (a pinch beginning) does not pull it.
  viewer.pan.onUpdate?.({
    numberOfPointers: 1,
    translationX: 0,
    translationY: -40,
  });
  expect(viewer.placed().y).toBe(0);
  viewer.pan.onUpdate?.({
    numberOfPointers: 1,
    translationX: 0,
    translationY: 50,
  });
  viewer.pan.onUpdate?.({
    numberOfPointers: 2,
    translationX: 0,
    translationY: 300,
  });
  expect(viewer.placed().y).toBe(50);
  // Short and slow: back to rest, with a spring for each of scale, x and y.
  viewer.pan.onDeactivate?.({
    canceled: false,
    translationY: 50,
    velocityY: 100,
  });
  expect(viewer.closed()).toBe(0);
  expect(media.springs).toEqual([1, 0, 0]);
  // Far.
  viewer.pan.onDeactivate?.({
    canceled: false,
    translationY: 200,
    velocityY: 100,
  });
  expect(viewer.closed()).toBe(1);
  // Fast: 2000 points a second is 2 a millisecond.
  viewer.pan.onDeactivate?.({
    canceled: false,
    translationY: 30,
    velocityY: 2000,
  });
  expect(viewer.closed()).toBe(2);
  // A drag the system cancelled closes nothing, however far it went.
  viewer.pan.onDeactivate?.({
    canceled: true,
    translationY: 400,
    velocityY: 5000,
  });
  expect(viewer.closed()).toBe(2);
  expect(media.springs).toEqual([1, 0, 0, 1, 0, 0]);
  useThemeKind("ios-glass");
});

test("a double tap zooms in and a second one zooms back out, each with a spring", () => {
  const viewer = androidViewer();
  viewer.tap.config.onActivate?.();
  expect(media.springs).toEqual([2, 0, 0]);
  viewer.tap.config.onActivate?.();
  expect(media.springs.slice(3)).toEqual([1, 0, 0]);
  useThemeKind("ios-glass");
});

const viewerProps = (over: r<Record<string, unknown>> = {}) => ({
  uri: "file:///cache/a.jpg",
  version: 0,
  accessibilityLabel: "Photo",
  loadingLabel: "Loading photo…",
  onLoad: () => undefined,
  onError: () => undefined,
  onClose: () => undefined,
  ...over,
});

test("the viewer shows the photo fitted to the screen on the page tone, in the platform's own zoom", () => {
  useThemeKind("ios-glass");
  const ios = draw(MediaViewer, viewerProps());
  expect(nodes(ios, "ScrollView")).toHaveLength(1);
  expect(nodes(ios, "Animated.View")).toHaveLength(0);
  const [image] = nodes(ios, "Image");
  expect(image?.props).toMatchObject({
    source: { uri: "file:///cache/a.jpg", cacheKey: "file:///cache/a.jpg#0" },
    contentFit: "contain",
    accessibilityLabel: "Photo",
  });
  expect(styleOf(image!)).toEqual({
    width: env.window.width,
    height: env.window.height,
  });
  expect(styleOf(nodes(ios, "View")[0]!).backgroundColor).toBe(
    env.theme.color.surface.screen.base,
  );
  useThemeKind("android");
  const android = draw(MediaViewer, viewerProps());
  expect(nodes(android, "ScrollView")).toHaveLength(0);
  expect(nodes(android, "Animated.View")).toHaveLength(1);
  expect(nodes(android, "Image")).toHaveLength(1);
  // A photo read again is a new source.
  const again = draw(MediaViewer, viewerProps({ version: 1 }));
  expect(nodes(again, "Image")[0]?.props.source).toEqual({
    uri: "file:///cache/a.jpg",
    cacheKey: "file:///cache/a.jpg#1",
  });
  useThemeKind("ios-glass");
});

test("the viewer tells the screen when the picture drew or failed, and a pull down at rest closes it", () => {
  useThemeKind("ios-glass");
  const seen: string[] = [];
  const tree = draw(
    MediaViewer,
    viewerProps({
      onLoad: () => seen.push("load"),
      onError: () => seen.push("error"),
      onClose: () => seen.push("close"),
    }),
  );
  const [image] = nodes(tree, "Image");
  call(image!, "onLoad");
  call(image!, "onError");
  call(nodes(tree, "ScrollView")[0]!, "onScrollEndDrag", {
    nativeEvent: { contentOffset: { x: 0, y: -200 }, zoomScale: 1 },
  });
  expect(seen).toEqual(["load", "error", "close"]);
});

test("while the photo is read the viewer waits, and a photo that cannot be shown says why in its place", () => {
  useThemeKind("ios-glass");
  const waiting = draw(MediaViewer, viewerProps({ uri: null }));
  expect(nodes(waiting, "Image")).toHaveLength(0);
  expect(nodes(waiting, "ScrollView")).toHaveLength(0);
  expect(
    nodes(waiting, "View").some(
      (node) => node.props.accessibilityLabel === "Loading photo…",
    ),
  ).toBe(true);
  const gone = draw(
    MediaViewer,
    viewerProps({ uri: null, failure: "Photo not available" }),
  );
  expect(text(gone)).toBe("Photo not available");
  expect(nodes(gone, "Image")).toHaveLength(0);
  // The reason wins over a file that is still given.
  const stale = draw(
    MediaViewer,
    viewerProps({ failure: "Photo not available" }),
  );
  expect(nodes(stale, "Image")).toHaveLength(0);
});

test("a photo that is unavailable, or would not draw twice, says why to the viewer and the bubble alike; one being read or showing does not", () => {
  const read = (over: r<Record<string, unknown>>) => ({
    state: { kind: "ready", uri: "file:///cache/a.jpg", mime: null },
    uri: "file:///cache/a.jpg",
    attempt: 0,
    ...over,
  });
  const failure = (over: r<Record<string, unknown>>) =>
    photoFailure(read(over) as never);
  expect(
    failure({ state: { kind: "unavailable", code: "gone" }, uri: null }),
  ).toBe("Photo not available");
  expect(
    failure({ state: { kind: "unavailable", code: "too_large" }, uri: null }),
  ).toBe("Photo too large to show here");
  // A file that would not draw twice.
  expect(failure({ uri: null, attempt: 2 })).toBe("Photo not available");
  expect(
    failure({ state: { kind: "waiting" }, uri: null, attempt: 1 }),
  ).toBeUndefined();
  expect(failure({})).toBeUndefined();
});

test("the menu's actions that open a screen name it by the message's id, and the others open none", () => {
  const chat = { chatKey: "chat-1", network: "whatsapp" } as const;
  expect(actionRoute("select", chat, "m9")).toEqual({
    pathname: "/media/text",
    params: { chatKey: "chat-1", network: "whatsapp", messageId: "m9" },
  });
  expect(actionRoute("forward", chat, "m9")).toEqual({
    pathname: "/forward",
    params: { chatKey: "chat-1", network: "whatsapp", messageId: "m9" },
  });
  expect(actionRoute("info", chat, "m9")).toEqual({
    pathname: "/message-info",
    params: { chatKey: "chat-1", network: "whatsapp", messageId: "m9" },
  });
  for (const action of ["reply", "copy", "remember", "star", "unstar"] as const)
    expect(actionRoute(action, chat, "m9")).toBeNull();
});

test("a tap on a tile of the gallery's Media shelf opens a photo in the viewer and a video in the system's viewer, and a message without its file opens nothing", () => {
  const handle = `mxc://telephone.computer.local/${"a".repeat(48)}`;
  const opened: string[] = [];
  const openers = {
    viewPhoto: (photo: string) => opened.push(`viewer ${photo}`),
    openAttachment: (event: r<{ messageId: string }>) =>
      opened.push(`system ${event.messageId}`),
  };
  const tile = (over: r<Record<string, unknown>>) => ({
    event: message(1, over),
    links: [],
  });
  openGalleryItem(tile({ media: handle, mediaKind: "image" }), openers);
  openGalleryItem(tile({ media: handle, mediaKind: "video" }), openers);
  openGalleryItem(tile({ media: null, mediaKind: null }), openers);
  openGalleryItem(
    tile({ media: handle, mediaKind: "image", removed: true }),
    openers,
  );
  expect(opened).toEqual([
    `viewer ${handle}`,
    `system ${message(1).messageId}`,
  ]);
});

test("the symbols the viewer's bar draws, Close and Share, are drawn at start so the bar finds them", () => {
  expect(BAR_SYMBOLS).toContain("close");
  expect(BAR_SYMBOLS).toContain("share");
});
