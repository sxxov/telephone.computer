import { expect, test } from "bun:test";
import {
  AT_REST,
  TAP,
  ZOOM,
  closes,
  doubleTapped,
  dragged,
  isTap,
  pinched,
  pullCloses,
  spread,
  type Placement,
} from "../../../packages/client/messenger/src/features/media/zoom";
import { zoomGesture } from "../../../packages/client/messenger/src/features/media/zoom-gesture";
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
import { loadModule } from "./media-native.support";
import type * as GalleryOpen from "../../../packages/client/messenger/src/features/media/gallery-opening";
import { message } from "./read-model.support";

const { openGalleryItem } = await loadModule<typeof GalleryOpen>(
  "features/media/gallery-opening.ts",
);
const ZoomScroll = await loadSource(
  "features/media/components/ZoomScroll.tsx",
  "ZoomScroll",
);
const ZoomPan = await loadSource(
  "features/media/components/ZoomPan.tsx",
  "ZoomPan",
);
const MediaViewer = await loadSource(
  "features/media/components/MediaViewer.tsx",
  "MediaViewer",
);
const SelectableText = await loadSource(
  "features/conversation/components/SelectableText.tsx",
  "SelectableText",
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
  expect(spread({ pageX: 0, pageY: 0 }, { pageX: 3, pageY: 4 })).toBe(5);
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
  // A tap hardly moves and is short.
  expect(isTap({ dx: 2, dy: -3, ms: 100 })).toBe(true);
  expect(isTap({ dx: TAP.slop, dy: 0, ms: 100 })).toBe(false);
  expect(isTap({ dx: 0, dy: 0, ms: TAP.ms })).toBe(false);
});

function gesture() {
  const shown: string[] = [];
  let closed = 0;
  const handlers = zoomGesture({
    size: () => SIZE,
    close: () => {
      closed += 1;
    },
    show: (at, how) =>
      shown.push(`${how} ${String(at.scale)} ${String(at.x)} ${String(at.y)}`),
  });
  return { handlers, shown, closed: () => closed };
}

const fingers = (apart: number) => [
  { pageX: 100, pageY: 300 },
  { pageX: 100 + apart, pageY: 300 },
];
const still = { dx: 0, dy: 0, vy: 0 };

test("two fingers pinch the photo and one finger then moves it, carrying on from where the pinch left it", () => {
  const { handlers, shown } = gesture();
  handlers.grant(0);
  handlers.move(fingers(100), still);
  handlers.move(fingers(200), still);
  expect(shown).toEqual(["follow 1 0 0", "follow 2 0 0"]);
  shown.length = 0;
  // One finger comes up, and the other's drag starts from there: no jump.
  handlers.move([{ pageX: 100, pageY: 300 }], { dx: 80, dy: 20, vy: 0 });
  handlers.move([{ pageX: 100, pageY: 300 }], { dx: 100, dy: 50, vy: 0 });
  expect(shown).toEqual(["follow 2 0 0", "follow 2 20 30"]);
  handlers.release(900, { dx: 100, dy: 50, vy: 0 });
  expect(shown.at(-1)).toBe("settle 2 20 30");
});

test("a pull down at rest follows the finger and closes when far or fast enough, and springs back otherwise; a pull up goes nowhere", () => {
  const far = gesture();
  far.handlers.grant(0);
  far.handlers.move([{ pageX: 0, pageY: 0 }], { dx: 4, dy: 50, vy: 0.1 });
  far.handlers.move([{ pageX: 0, pageY: 0 }], { dx: 4, dy: -60, vy: 0 });
  expect(far.shown).toEqual(["follow 1 0 50", "follow 1 0 0"]);
  far.handlers.release(800, { dx: 4, dy: 200, vy: 0.1 });
  expect(far.closed()).toBe(1);
  expect(far.shown).toHaveLength(2);

  const short = gesture();
  short.handlers.grant(0);
  short.handlers.release(800, { dx: 0, dy: 60, vy: 0.1 });
  expect(short.closed()).toBe(0);
  expect(short.shown).toEqual(["settle 1 0 0"]);

  const flick = gesture();
  flick.handlers.grant(0);
  flick.handlers.release(300, { dx: 0, dy: 40, vy: 2 });
  expect(flick.closed()).toBe(1);

  const cancelled = gesture();
  cancelled.handlers.grant(0);
  cancelled.handlers.terminate();
  expect(cancelled.shown).toEqual(["settle 1 0 0"]);
});

test("two quick taps zoom in, the next two zoom back out, and a slow second tap is only a tap", () => {
  const { handlers, shown } = gesture();
  const tap = (at: number) => {
    handlers.grant(at);
    handlers.release(at + 60, { dx: 1, dy: 1, vy: 0 });
  };
  tap(1000);
  tap(1200);
  expect(shown).toEqual(["settle 1 0 0", "settle 2 0 0"]);
  // The pair is used up: this tap starts a new one.
  tap(1300);
  expect(shown.at(-1)).toBe("settle 2 0 0");
  tap(1400);
  expect(shown.at(-1)).toBe("settle 1 0 0");
  tap(2000);
  tap(2000 + TAP.doubleMs + 100);
  expect(shown.at(-1)).toBe("settle 1 0 0");
});

test("iOS zooms with the system's scroll view, and a pull down at rest closes the viewer", () => {
  useThemeKind("ios-glass");
  let closed = 0;
  const tree = draw(ZoomScroll, {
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

test("Android moves the photo's transform from the touches: a pinch scales it and a pull down closes the viewer", () => {
  useThemeKind("android");
  env.native.motion.length = 0;
  let closed = 0;
  const tree = draw(ZoomPan, {
    size: SIZE,
    onClose: () => {
      closed += 1;
    },
    children: null,
  });
  const [view] = nodes(tree, "Animated.View");
  expect(styleOf(view!)).toMatchObject({ width: 400, height: 800 });
  const event = (touches: readonly object[], timestamp = 0) => ({
    nativeEvent: { timestamp, touches },
  });
  call(view!, "onPanResponderGrant", event([]));
  call(view!, "onPanResponderMove", event(fingers(100)), still);
  call(view!, "onPanResponderMove", event(fingers(200)), still);
  expect(env.native.motion.slice(-3)).toEqual(["set 2", "set 0", "set 0"]);
  call(view!, "onPanResponderRelease", event([], 900), { dx: 0, dy: 0, vy: 0 });
  expect(env.native.motion.slice(-3)).toEqual([
    "spring 2 native",
    "spring 0 native",
    "spring 0 native",
  ]);
  expect(closed).toBe(0);
  call(view!, "onPanResponderTerminate");
  expect(env.native.motion.slice(-3)).toEqual([
    "spring 2 native",
    "spring 0 native",
    "spring 0 native",
  ]);
  // A fresh viewer at rest: a pull far enough closes it and springs nowhere.
  const rest = nodes(
    draw(ZoomPan, {
      size: SIZE,
      onClose: () => {
        closed += 1;
      },
      children: null,
    }),
    "Animated.View",
  )[0];
  env.native.motion.length = 0;
  call(rest!, "onPanResponderGrant", event([]));
  call(rest!, "onPanResponderMove", event([{ pageX: 0, pageY: 0 }]), {
    dx: 0,
    dy: 220,
    vy: 0.2,
  });
  expect(env.native.motion).toEqual(["set 1", "set 0", "set 220"]);
  call(rest!, "onPanResponderRelease", event([], 700), {
    dx: 0,
    dy: 220,
    vy: 0.2,
  });
  expect(closed).toBe(1);
  expect(env.native.motion).toHaveLength(3);
  useThemeKind("ios-glass");
});

const photo = (over: r<Record<string, unknown>> = {}) => ({
  state: { kind: "ready", uri: "file:///cache/a.jpg", mime: "image/jpeg" },
  uri: "file:///cache/a.jpg",
  drawn: false,
  attempt: 0,
  onLoad: () => undefined,
  onError: () => undefined,
  ...over,
});

test("the viewer shows the photo fitted to the screen on the page colour, in the platform's own zoom", () => {
  useThemeKind("ios-glass");
  const ios = draw(MediaViewer, { image: photo(), onClose: () => undefined });
  expect(nodes(ios, "ScrollView")).toHaveLength(1);
  const [image] = nodes(ios, "Image");
  expect(image?.props).toMatchObject({
    source: { uri: "file:///cache/a.jpg", cacheKey: "0" },
    contentFit: "contain",
    accessibilityLabel: "Photo",
  });
  expect(styleOf(image!)).toEqual({ width: 390, height: 800 });
  expect(styleOf(nodes(ios, "View")[0]!).backgroundColor).toBe(
    env.theme.tokens.background,
  );
  useThemeKind("android");
  const android = draw(MediaViewer, {
    image: photo(),
    onClose: () => undefined,
  });
  expect(nodes(android, "ScrollView")).toHaveLength(0);
  expect(nodes(android, "Animated.View")).toHaveLength(1);
  expect(nodes(android, "Image")).toHaveLength(1);
  // A photo read again is a new source.
  const again = draw(MediaViewer, {
    image: photo({ attempt: 1 }),
    onClose: () => undefined,
  });
  expect(nodes(again, "Image")[0]?.props.source).toEqual({
    uri: "file:///cache/a.jpg",
    cacheKey: "1",
  });
  useThemeKind("ios-glass");
});

test("while the photo is read the viewer waits, and a photo that cannot be shown says why", () => {
  useThemeKind("ios-glass");
  const waiting = draw(MediaViewer, {
    image: photo({ state: { kind: "waiting" }, uri: null }),
    onClose: () => undefined,
  });
  expect(nodes(waiting, "Image")).toHaveLength(0);
  expect(
    nodes(waiting, "View").some(
      (node) => node.props.accessibilityLabel === "Loading photo…",
    ),
  ).toBe(true);
  const gone = draw(MediaViewer, {
    image: photo({ state: { kind: "unavailable", code: "gone" }, uri: null }),
    onClose: () => undefined,
  });
  expect(text(gone)).toBe("Photo not available");
  const large = draw(MediaViewer, {
    image: photo({
      state: { kind: "unavailable", code: "too_large" },
      uri: null,
    }),
    onClose: () => undefined,
  });
  expect(text(large)).toBe("Photo too large to show here");
  // A photo that would not draw twice says so, as the bubble does.
  const failedTwice = draw(MediaViewer, {
    image: photo({ uri: null, attempt: 2 }),
    onClose: () => undefined,
  });
  expect(text(failedTwice)).toBe("Photo not available");
});

test("Select shows the message as the system's selectable text, with its links still tappable", () => {
  useThemeKind("ios-glass");
  env.native.opened.length = 0;
  const sent = new Date(2026, 9, 17).getTime();
  const tree = draw(SelectableText, {
    text: "Menu at https://example.com/menu, call 012-345 6789",
    sentAt: sent,
  });
  const [scroll] = nodes(tree, "ScrollView");
  expect(scroll?.props.contentInsetAdjustmentBehavior).toBe("automatic");
  const words = nodes(tree, "Text")[0];
  expect(words?.props.selectable).toBe(true);
  expect(text(words)).toBe(
    "Menu at https://example.com/menu, call 012-345 6789",
  );
  const links = nodes(tree, "Text").filter(
    (node) => node.props.accessibilityRole === "link",
  );
  expect(links).toHaveLength(2);
  call(links[1]!, "onPress");
  expect(env.native.opened).toEqual(["tel:0123456789"]);
  // The route names the message, not its words.
  const chat = { chatKey: "chat-1", network: "whatsapp" } as const;
  expect(actionRoute("select", chat, "message-9")).toEqual({
    pathname: "/media/text",
    params: { chatKey: "chat-1", network: "whatsapp", messageId: "message-9" },
  });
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
