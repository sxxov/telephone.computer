import { expect, test } from "bun:test";
import {
  CONVERSATION,
  glassTrailing,
} from "../../../packages/client/messenger/src/ui/theme/conversation";
import { MEDIA } from "../../../packages/client/messenger/src/ui/theme/media";
import { screenMargin } from "../../../packages/client/messenger/src/ui/theme/layout";
import { concentric } from "../../../packages/client/messenger/src/ui/theme/radius";
import { noop } from "./ui-kit.support";
import {
  accessibilityLabelOf,
  createElement,
  draw,
  env,
  iconNames,
  loadSource,
  logos,
  mount,
  nodes,
  pressable,
  pressedStyle,
  styleOf,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The conversation's media parts of the kit (ui.md 3.2): the photo in a
// message, a named attachment, the chat's title in the bar and the title
// place `useBarActions` gives the bar. Rules, not looks: what each part
// draws for its data, and what a press does.

const MessagePhoto = await loadSource(
  "ui/domain/conversation/MessagePhoto.tsx",
  "MessagePhoto",
);
const MessageFile = await loadSource(
  "ui/domain/conversation/MessageFile.tsx",
  "MessageFile",
);
const ConversationHeader = await loadSource(
  "ui/domain/conversation/ConversationHeader.tsx",
  "ConversationHeader",
);
const useBarActions = (await loadSource(
  "ui/controls/BarActions.tsx",
  "useBarActions",
)) as unknown as (options: r<Record<string, unknown>>) => unknown;

const { barTakeover } =
  (await import("../../../packages/client/messenger/src/ui/controls/barTakeover")) as {
    barTakeover: { enter: () => void; leave: () => void };
  };

const BOTH: readonly ThemeKind[] = ["ios", "android"];

const frame = {
  corners: { topLeft: 15, topRight: 15, bottomRight: 12, bottomLeft: 3 },
  pill: "08:46",
};

const photo = (over: r<Record<string, unknown>> = {}) => ({
  frame,
  uri: null,
  drawn: false,
  label: "Photo",
  openLabel: "Open photo",
  ...over,
});

const FILE = "file:///cache/a.jpg";

test("a photo that is still read stands in as the Image icon on the placeholder, in the frame it keeps once it draws", () => {
  for (const kind of BOTH) {
    useThemeKind(kind);
    const waiting = draw(MessagePhoto, photo());
    expect(iconNames(waiting)).toEqual(["photo"]);
    expect(nodes(waiting, "Image")).toHaveLength(0);
    const drawing = draw(MessagePhoto, photo({ uri: FILE }));
    const drawn = draw(MessagePhoto, photo({ uri: FILE, drawn: true }));
    const frameOf = (tree: unknown) => styleOf(nodes(tree, "View")[0]!);
    expect(frameOf(drawing)).toEqual(frameOf(waiting));
    expect(frameOf(drawn)).toEqual(frameOf(waiting));
    // The frame is 4:3 and takes the corners it was given.
    expect(frameOf(waiting)).toMatchObject({
      aspectRatio: MEDIA.photo.aspect,
      borderTopLeftRadius: 15,
      borderBottomRightRadius: 12,
      borderBottomLeftRadius: 3,
    });
    expect(frameOf(waiting).backgroundColor).toBe(
      env.theme.color.content.photoPlaceholder,
    );
  }
});

test("the time sits in a pill at the photo's corner, concentric with the photo's corner there, and a captioned photo has none", () => {
  for (const kind of BOTH) {
    useThemeKind(kind);
    const tree = draw(MessagePhoto, photo());
    const pill = nodes(tree, "View").find(
      (node) => styleOf(node).position === "absolute",
    )!;
    expect(text(pill)).toBe("08:46");
    expect(styleOf(pill)).toMatchObject({
      right: MEDIA.photo.pill.inset,
      bottom: MEDIA.photo.pill.inset,
      backgroundColor: env.theme.color.scrim.media,
      borderRadius: Math.max(
        MEDIA.photo.pill.minRadius,
        concentric(12, MEDIA.photo.pill.inset),
      ),
    });
    // Never squarer than the pill's own minimum, whatever the photo's corner.
    const square = draw(
      MessagePhoto,
      photo({
        frame: { ...frame, corners: { ...frame.corners, bottomRight: 0 } },
      }),
    );
    const small = nodes(square, "View").find(
      (node) => styleOf(node).position === "absolute",
    )!;
    expect(styleOf(small).borderRadius).toBe(MEDIA.photo.pill.minRadius);
    expect(
      text(draw(MessagePhoto, photo({ frame: { ...frame, pill: null } }))),
    ).toBe("");
  }
});

test("a drawn photo is labelled, one still drawing is not, and a new version loads the file again", () => {
  useThemeKind("ios");
  const drawing = draw(MessagePhoto, photo({ uri: FILE }));
  const [loading] = nodes(drawing, "Image");
  expect(loading?.props).toMatchObject({
    source: { uri: FILE, cacheKey: `${FILE}#0` },
    recyclingKey: FILE,
    contentFit: "cover",
    accessible: false,
  });
  expect(loading?.props.accessibilityLabel).toBeUndefined();
  const drawn = draw(MessagePhoto, photo({ uri: FILE, drawn: true }));
  expect(nodes(drawn, "Image")[0]?.props).toMatchObject({
    accessible: true,
    accessibilityLabel: "Photo",
  });
  const again = draw(MessagePhoto, photo({ uri: FILE, version: 1 }));
  expect(nodes(again, "Image")[0]?.props.source).toEqual({
    uri: FILE,
    cacheKey: `${FILE}#1`,
  });
  expect(nodes(again, "Image")[0]?.props.key).toBeUndefined();
});

test("two photos at the same version are two cache entries, so each draws its own picture and not the first one cached", () => {
  useThemeKind("ios");
  const keyOf = (uri: string, version?: number) =>
    (
      nodes(draw(MessagePhoto, photo({ uri, version })), "Image")[0]?.props
        .source as { cacheKey: string }
    ).cacheKey;
  const first = keyOf("file:///cache/a.jpg", 0);
  const second = keyOf("file:///cache/b.jpg", 0);
  expect(second).not.toBe(first);
  // No version is version 0, and a photo read again is a new entry of the same file.
  expect(keyOf("file:///cache/b.jpg")).toBe(second);
  expect(keyOf("file:///cache/a.jpg", 1)).not.toBe(first);
});

test("the picture tells its owner when it drew and when it failed", () => {
  useThemeKind("ios");
  const seen: string[] = [];
  const tree = draw(
    MessagePhoto,
    photo({
      uri: FILE,
      onLoad: () => seen.push("load"),
      onError: () => seen.push("error"),
    }),
  );
  const [image] = nodes(tree, "Image");
  (image?.props.onLoad as () => void)();
  (image?.props.onError as () => void)();
  expect(seen).toEqual(["load", "error"]);
});

test("a photo that cannot be shown says why in place of the icon and the picture, and opens nothing", () => {
  useThemeKind("ios");
  const tree = draw(
    MessagePhoto,
    photo({ uri: FILE, note: "Photo too large to show here", onOpen: noop }),
  );
  expect(text(tree)).toContain("Photo too large to show here");
  expect(iconNames(tree)).toEqual([]);
  expect(nodes(tree, "Image")).toHaveLength(0);
  expect(nodes(tree, "Pressable")).toHaveLength(0);
});

test("a photo that is shown opens when pressed, with the label for it, and one without a handler or a file is only shown", () => {
  for (const kind of BOTH) {
    useThemeKind(kind);
    let opened = 0;
    const onOpen = () => {
      opened += 1;
    };
    const tree = draw(MessagePhoto, photo({ uri: FILE, drawn: true, onOpen }));
    const button = pressable(tree, "Open photo");
    (button.props.onPress as () => void)();
    expect(opened).toBe(1);
    // It takes the pressed state of every control: the photo dims on iOS, and Android ripples.
    if (kind === "ios")
      expect(pressedStyle(button)).toMatchObject({
        opacity: env.theme.state.pressedOpacity,
      });
    else expect(button.props.android_ripple).toBeDefined();
    expect(
      nodes(draw(MessagePhoto, photo({ uri: FILE })), "Pressable"),
    ).toHaveLength(0);
    expect(
      nodes(draw(MessagePhoto, photo({ onOpen })), "Pressable"),
    ).toHaveLength(0);
  }
});

test("an attachment that is not a photo is named, and a handler makes it a button that is the platform's touch height", () => {
  for (const kind of BOTH) {
    useThemeKind(kind);
    const named = draw(MessageFile, { title: "Voice message" });
    expect(text(named)).toBe("Voice message");
    expect(iconNames(named)).toEqual(["document"]);
    // Its glyph can say what it is: a voice message's waveform (AD0-96).
    expect(
      iconNames(draw(MessageFile, { title: "Voice message", icon: "voice" })),
    ).toEqual(["voice"]);
    expect(nodes(named, "Pressable")).toHaveLength(0);
    let opened = 0;
    const file = draw(MessageFile, {
      title: "File",
      openLabel: "Open File",
      onOpen: () => {
        opened += 1;
      },
    });
    const button = pressable(file, "Open File");
    expect(button.props.accessibilityState).toMatchObject({ busy: false });
    (button.props.onPress as () => void)();
    expect(opened).toBe(1);
    expect(
      nodes(button, "View").some(
        (node) => (styleOf(node).minHeight as number) >= env.theme.size.hit,
      ),
    ).toBe(true);
  }
});

test("an attachment on its way is held and takes no second press", () => {
  useThemeKind("ios");
  const busy = draw(MessageFile, {
    title: "Opening…",
    openLabel: "Open Voice message",
    onOpen: noop,
    busy: true,
  });
  expect(text(busy)).toBe("Opening…");
  expect(pressable(busy, "Open Voice message").props).toMatchObject({
    disabled: true,
    accessibilityState: { busy: true },
  });
});

const header = (over: r<Record<string, unknown>> = {}) => ({
  title: "Tan family",
  network: "whatsapp",
  members: "6 members",
  avatar: { name: "Tan family", photo: FILE, kind: "group" },
  onPress: noop,
  accessibilityLabel: "Tan family, 6 members. Open chat settings",
  ...over,
});

test("the chat's title is one button with its avatar, name, network and member count, on both platforms", () => {
  for (const kind of BOTH) {
    useThemeKind(kind);
    let opened = 0;
    const tree = draw(
      ConversationHeader,
      header({
        onPress: () => {
          opened += 1;
        },
      }),
    );
    const button = pressable(tree, "Tan family, 6 members. Open chat settings");
    (button.props.onPress as () => void)();
    expect(opened).toBe(1);
    expect(text(button)).toContain("Tan family");
    expect(text(button)).toContain("6 members");
    expect(logos(button)).toEqual(["whatsapp"]);
    // The chat's photo goes over its initials, in the 36 avatar.
    expect(nodes(button, "Image")[0]?.props.source).toEqual({ uri: FILE });
    expect(
      nodes(button, "View").some(
        (node) =>
          styleOf(node).width === env.theme.size.avatar.inline &&
          styleOf(node).height === env.theme.size.avatar.inline,
      ),
    ).toBe(true);
    // It is never taller than a bar's touch target would be short, and it takes the bar's width less a margin, a bar button and its gap on each side (AD0-83).
    expect(
      nodes(button, "View").some(
        (node) => styleOf(node).minHeight === env.theme.size.hit,
      ),
    ).toBe(true);
    const room = nodes(tree, "View").find(
      (node) => styleOf(node).maxWidth !== undefined,
    )!;
    const margin = screenMargin(
      env.theme.layout.screenMargins,
      env.window.width,
    ).title;
    // On iOS the title sits in one glass capsule, whose room at each end (4 pt, and at the trailing end the round rim's more) the title's own width gives up (C147, K-4).
    const glass =
      kind === "android"
        ? 0
        : env.theme.spacing[1] + glassTrailing(env.theme.size.hit);
    expect(styleOf(room).maxWidth).toBeCloseTo(
      env.window.width -
        2 * (margin + env.theme.size.hit + env.theme.layout.item) -
        glass,
    );
  }
});

test("the capsule's trailing room is the rim's inset at the lowest line plus a fixed air, so it is 8 at the default height and grows with the capsule", () => {
  expect(glassTrailing(44)).toBeCloseTo(8, 0);
  // The largest text (the capsule 54 to 57 pt tall): the round end is further in at the lowest line, by about 3 to 4 pt.
  expect(glassTrailing(54)).toBeGreaterThan(glassTrailing(44) + 2.5);
  expect(glassTrailing(57)).toBeGreaterThan(glassTrailing(54));
  // The air at the lowest line's baseline corner is the same at every height.
  const { glassBaselineRise, glassAir } = CONVERSATION.title;
  const air = (height: number) => {
    const radius = height / 2;
    const down = radius - glassBaselineRise;
    return (
      glassTrailing(height) - (radius - Math.sqrt(radius ** 2 - down ** 2))
    );
  };
  for (const height of [44, 50, 54, 57])
    expect(air(height)).toBeCloseTo(glassAir);
});

test("a chat without a count shows no count, and the name is cut to one line", () => {
  useThemeKind("ios");
  const tree = draw(
    ConversationHeader,
    header({
      members: undefined,
      accessibilityLabel: "Tan family. Open chat settings",
    }),
  );
  expect(text(tree)).toBe("Tan family");
  const name = nodes(tree, "Text").find((node) => text(node) === "Tan family")!;
  expect(name.props.numberOfLines).toBe(1);
});

/** `useBarActions` called from a component, as a screen calls it. */
function Bar(props: r<Record<string, unknown>>) {
  return useBarActions(props);
}

const titleOf = (name: string) =>
  createElement(ConversationHeader as never, header({ title: name }));

test("the bar's title is a view the bar draws in the title's place, set once and drawn again when the screen gives another", () => {
  useThemeKind("ios");
  const shown = mount(Bar as never, { title: titleOf("Tan family") });
  const [screen] = nodes(shown.tree, "Stack.Screen");
  const options = screen?.props.options as {
    headerTitle: () => unknown;
  };
  expect(text(draw(options.headerTitle as never, {}))).toContain("Tan family");
  // The same place shows the next view without the navigator being told again.
  shown.update({ title: titleOf("Work") });
  const [again] = nodes(shown.tree, "Stack.Screen");
  expect(again?.props.options).toBe(options);
  expect(text(draw(options.headerTitle as never, {}))).toContain("Work");
  shown.unmount();
});

test("a place already on screen draws the view the screen gives next", () => {
  useThemeKind("ios");
  const shown = mount(Bar as never, { title: titleOf("Tan family") });
  const options = nodes(shown.tree, "Stack.Screen")[0]?.props.options as {
    headerTitle: () => unknown;
  };
  const place = mount(options.headerTitle as never, {});
  place.flush();
  expect(text(place.tree)).toContain("Tan family");
  shown.update({ title: titleOf("Work") });
  shown.flush();
  place.update({});
  expect(text(place.tree)).toContain("Work");
  place.unmount();
  shown.unmount();
});

test("when selection mode's bar goes, the screen sets its title view and back again, which the selection had replaced", () => {
  useThemeKind("android");
  const shown = mount(Bar as never, { title: titleOf("Tan family") });
  shown.flush();
  const before = nodes(shown.tree, "Stack.Screen")[0]?.props.options;
  expect(before).toMatchObject({
    headerBackVisible: true,
    gestureEnabled: true,
  });
  // While the selection's bar is up, nothing is set again.
  barTakeover.enter();
  shown.update({ title: titleOf("Tan family") });
  expect(nodes(shown.tree, "Stack.Screen")[0]?.props.options).toBe(before);
  barTakeover.leave();
  shown.flush();
  shown.update({ title: titleOf("Tan family") });
  const after = nodes(shown.tree, "Stack.Screen")[0]?.props.options as {
    headerTitle: () => unknown;
  };
  expect(after).not.toBe(before);
  expect(after).toMatchObject({
    headerBackVisible: true,
    gestureEnabled: true,
  });
  expect(text(draw(after.headerTitle as never, {}))).toContain("Tan family");
  shown.unmount();
});

test("without a title view the bar leaves the route's own title alone, and the buttons still draw", () => {
  useThemeKind("ios");
  const shown = mount(Bar as never, {
    trailing: [{ label: "Search this chat", icon: "search", onPress: noop }],
  });
  expect(nodes(shown.tree, "Stack.Screen")).toHaveLength(0);
  const buttons = nodes(shown.tree, "Stack.Toolbar.Button");
  expect(buttons.map((node: r<Node>) => accessibilityLabelOf(node))).toEqual([
    "Search this chat",
  ]);
  shown.unmount();
});
