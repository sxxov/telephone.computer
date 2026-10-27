import { expect, test } from "bun:test";
import { kitModule } from "./ui-kit.support";
import {
  draw,
  env,
  load,
  logos,
  mount,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { glyphOf } from "./ui-glyph.support";

// The identity components (ui-library.md §7.6): each size and tone is a role
// the kit resolves per platform, and every visual prop changes what is drawn
// on iOS and on Android.

const Avatar = await load("identity/Avatar.tsx", "Avatar");
const IconTile = await load("identity/IconTile.tsx", "IconTile");
const HeroIcon = await load("identity/HeroIcon.tsx", "HeroIcon");
const Badge = await load("identity/Badge.tsx", "Badge");
const NetworkBadge = await load("identity/NetworkBadge.tsx", "NetworkBadge");
const BrandLogo = await load("identity/BrandLogo.tsx", "BrandLogo");
const SpaceIcon = await load("identity/SpaceIcon.tsx", "SpaceIcon");

type AvatarRole = "inline" | "list" | "chatRow" | "strip" | "header" | "bar";
type AvatarMarks = {
  size: number;
  initials: number;
  glyph: number;
  corner: number;
  cornerOffset: number;
};
const { marks } = (await kitModule("theme/marks.ts")) as {
  marks: (theme: unknown) => { avatar: Record<AvatarRole, AvatarMarks> };
};
const { SHAPE_PATHS } = (await kitModule("identity/shape/shapeArt.ts")) as {
  SHAPE_PATHS: Record<string, string>;
};
const { badgeCap } = (await kitModule("../lib/format/badge.ts")) as {
  badgeCap: (count: number) => string;
};

const PLATFORMS: readonly ThemeKind[] = ["ios", "android"];
const ROLES: readonly AvatarRole[] = [
  "inline",
  "list",
  "chatRow",
  "strip",
  "header",
  "bar",
];

/** The views drawn with this fill. */
const filled = (tree: unknown, fill: unknown): Node[] =>
  nodes(tree, "View").filter(
    (node: r<Node>) => styleOf(node).backgroundColor === fill,
  );

/** The corner mark placed at the top or the bottom of an avatar. */
const corner = (tree: unknown, at: "top" | "bottom"): Node | undefined =>
  nodes(tree, "View").find(
    (node: r<Node>) =>
      styleOf(node).position === "absolute" && at in styleOf(node),
  );

test("an avatar is its size role on both platforms, in the one neutral monogram whatever its seed", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    for (const size of ROLES) {
      const role = marks(env.theme).avatar[size];
      const tree = draw(Avatar, { name: "Aisha Rahman", size }) as Node;
      expect({ kind, size, box: styleOf(tree) }).toMatchObject({
        box: {
          width: env.theme.size.avatar[size],
          height: env.theme.size.avatar[size],
        },
      });
      expect(text(tree)).toBe("AR");
      const [initials] = nodes(tree, "Text");
      expect(styleOf(initials!)).toMatchObject({
        fontSize: role.initials,
        color: env.theme.color.content.avatarInitials,
      });
      expect(filled(tree, env.theme.color.content.avatarFill)).toHaveLength(1);
    }
    expect(draw(Avatar, { name: "Ben", size: "list", seed: "a" })).toEqual(
      draw(Avatar, { name: "Ben", size: "list", seed: "b" }),
    );
  }
});

test("an avatar without a name to draw (an account with none yet, a bare number) shows the person glyph in the monogram's place, a group the people glyph", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const role = marks(env.theme).avatar.list;
    for (const name of ["", "  ", "+60 12-345 6789"]) {
      const tree = draw(Avatar, { name, size: "list" });
      expect({ kind, name, words: text(tree) }).toEqual({
        kind,
        name,
        words: "",
      });
      expect(symbols(tree, "person")[0]?.props.size).toBe(role.glyph);
      expect(filled(tree, env.theme.color.content.avatarFill)).toHaveLength(1);
    }
    const group = draw(Avatar, { name: "", size: "list", kind: "group" });
    expect(symbols(group, "people")).toHaveLength(1);
    // A name keeps its monogram, and no glyph.
    const named = draw(Avatar, { name: "Aisha", size: "list" });
    expect(text(named)).toBe("A");
    expect(symbols(named, "person")).toHaveLength(0);
  }
});

test("a photo draws over the monogram, and one that fails to load leaves the monogram", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const avatar = mount(Avatar, {
      name: "Aisha",
      size: "chatRow",
      photo: "file:///aisha.jpg",
    });
    const [photo] = nodes(avatar.tree, "Image");
    expect(photo?.props.source).toEqual({ uri: "file:///aisha.jpg" });
    expect(text(avatar.tree)).toBe("A");
    (photo?.props.onError as () => void)();
    avatar.flush();
    expect(nodes(avatar.tree, "Image")).toHaveLength(0);
    expect(text(avatar.tree)).toBe("A");
  }
});

test("a group chat's avatar is M3 Expressive's 4-sided cookie on Android, its photo seen through the shape, and a circle on iOS; a photo that fails says so", () => {
  useThemeKind("android");
  const errors: string[] = [];
  const group = draw(Avatar, {
    name: "Tan family",
    size: "chatRow",
    kind: "group",
    photo: "file:///tans.jpg",
    onPhotoError: () => errors.push("tans"),
  });
  const paths = nodes(group, "Path").map((node: r<Node>) => node.props.d);
  expect(paths).toContain(SHAPE_PATHS.cookie4Sided);
  // The photo is drawn inside the shape's own path, so outside it is transparent: no cover in the page colour, which was a square plate on a card and a hairline at the box's sides.
  const [clip] = nodes(group, "ClipPath");
  expect(clip?.props.id).toBe("clip-cookie4Sided");
  expect(nodes(clip, "Path").map((node: r<Node>) => node.props.d)).toEqual([
    SHAPE_PATHS.cookie4Sided,
  ]);
  const [drawn] = nodes(group, "SvgImage");
  expect(drawn?.props).toMatchObject({
    href: { uri: "file:///tans.jpg" },
    clipPath: "url(#clip-cookie4Sided)",
    preserveAspectRatio: "xMidYMid slice",
  });
  expect(
    nodes(group, "Path").filter(
      (node: r<Node>) => node.props.fillRule === "evenodd",
    ),
  ).toHaveLength(0);
  // The vector image reports no failure, so a hidden image of the same file does.
  const [photo] = nodes(group, "Image");
  expect(photo?.props.source).toEqual({ uri: "file:///tans.jpg" });
  (photo?.props.onError as () => void)();
  expect(errors).toEqual(["tans"]);
  // A person stays a circle on Android; every avatar is a circle on iOS.
  const person = draw(Avatar, { name: "Mum", size: "chatRow" });
  expect(nodes(person, "Path")).toHaveLength(0);
  useThemeKind("ios");
  const ios = draw(Avatar, {
    name: "Tan family",
    size: "chatRow",
    kind: "group",
  });
  expect(nodes(ios, "Path")).toHaveLength(0);
});

test("the person's own avatar as a bar button fills the 44 pt glass circle on iOS and is M3's 32 dp on Android", () => {
  for (const [kind, size] of [
    ["ios", 44],
    ["android", 32],
  ] as const) {
    useThemeKind(kind);
    expect(
      styleOf(draw(Avatar, { name: "Aisha", size: "bar" }) as Node),
    ).toMatchObject({
      width: size,
      height: size,
    });
  }
});

test("the network's logo sits at the bottom corner on a ring of the surface behind, sized to the avatar", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    for (const size of ["list", "header"] as const) {
      const role = marks(env.theme).avatar[size];
      const tree = draw(Avatar, { name: "Ben", size, badge: "instagram" });
      expect(logos(tree)).toEqual(["instagram"]);
      expect(styleOf(corner(tree, "bottom")!)).toMatchObject({
        right: role.cornerOffset,
        bottom: role.cornerOffset,
      });
      const [ring] = filled(tree, env.theme.color.surface.screen.raised);
      expect(styleOf(ring!)).toMatchObject({
        width: role.corner,
        height: role.corner,
      });
    }
    expect(logos(draw(Avatar, { name: "Ben", size: "list" }))).toEqual([]);
  }
});

test("the (+) takes the bottom corner, and onRemove makes the avatar the remove button with a mark at the top", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const add = draw(Avatar, {
      name: "Aisha",
      size: "header",
      badge: "whatsapp",
      addBadge: true,
    });
    expect(symbols(add, "add")).toHaveLength(1);
    expect(logos(add)).toEqual([]);
    expect(filled(add, env.theme.color.accent.fill)).toHaveLength(1);
    const removed: string[] = [];
    const tree = draw(Avatar, {
      name: "Aisha",
      size: "strip",
      onRemove: () => removed.push("Aisha"),
    });
    expect(symbols(tree, "close")).toHaveLength(1);
    expect(corner(tree, "top")).toBeDefined();
    // The remove mark is the quiet grey, never the loudest mark of a strip (AD0-92); the (+) keeps the accent.
    expect(filled(tree, env.theme.color.text.secondary)).toHaveLength(1);
    expect(filled(tree, env.theme.color.accent.fill)).toHaveLength(0);
    (pressable(tree, "Remove Aisha").props.onPress as () => void)();
    expect(removed).toEqual(["Aisha"]);
  }
});

test("an avatar is decoration unless it is the only name on screen, then it names the person and the network", () => {
  useThemeKind("android");
  const quiet = draw(Avatar, { name: "Aisha", size: "list" }) as Node;
  expect(quiet.props.accessible).toBe(false);
  const named = draw(Avatar, {
    name: "Aisha",
    size: "list",
    badge: "facebook_messenger",
    accessibilityLabel: "Aisha",
  }) as Node;
  expect(named.props).toMatchObject({
    accessible: true,
    accessibilityRole: "image",
    accessibilityLabel: "Aisha, Messenger",
  });
});

const TONES = ["neutral", "accent", "destructive"] as const;

test("a row's tile is a filled circle on Android; on iOS the bare symbol in the row's column, except the accent tone, which is the accent circle (AD0-34); each tone its own", () => {
  useThemeKind("android");
  const fills = TONES.map((tone) => {
    const tree = draw(IconTile, { icon: "bell", size: "row", tone }) as Node;
    expect(styleOf(tree)).toMatchObject({ width: 40, height: 40 });
    expect(symbols(tree, "bell")[0]?.props.size).toBe(24);
    return styleOf(tree).backgroundColor;
  });
  expect(new Set(fills).size).toBe(3);
  useThemeKind("ios");
  const looks = TONES.map((tone) => {
    const tree = draw(IconTile, { icon: "bell", size: "row", tone }) as Node;
    expect(styleOf(tree)).toMatchObject({ width: env.theme.size.tile.row });
    return {
      fill: styleOf(tree).backgroundColor,
      ink: symbols(tree, "bell")[0]?.props.tintColor,
    };
  });
  expect(looks).toEqual([
    { fill: undefined, ink: env.theme.color.text.primary },
    { fill: env.theme.color.accent.fill, ink: env.theme.color.text.onAccent },
    { fill: undefined, ink: env.theme.color.status.destructive },
  ]);
});

/** A hero's fill: the circle's on iOS, the cookie's on Android, which also checks the shape of each. */
function heroFill(tree: unknown, kind: (typeof PLATFORMS)[number]): unknown {
  if (kind === "android") {
    const [shape] = nodes(tree, "Path");
    expect(shape?.props.d).toBe(SHAPE_PATHS.cookie12Sided);
    expect(nodes(tree, "Svg")[0]?.props.width).toBe(env.theme.size.tile.hero);
    return shape?.props.fill;
  }
  expect(nodes(tree, "Path")).toHaveLength(0);
  const circle = styleOf(tree as Node);
  expect(circle).toMatchObject({
    width: env.theme.size.tile.hero,
    height: env.theme.size.tile.hero,
    borderRadius: env.theme.radius.control,
  });
  return circle.backgroundColor;
}

test("a hero tile is its platform's hero (AD0-34), and a step's number keeps its filled circle on both platforms", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const hero = draw(IconTile, { icon: "space", size: "hero" });
    // The chosen grey, which Android's light page (1.17:1) lifts to the separator grey so the cookie reads (AD0-35).
    expect(heroFill(hero, kind)).toBe(
      kind === "android"
        ? env.theme.color.line.separator
        : env.theme.color.state.selected,
    );
    expect(symbols(hero, "space")[0]?.props.size).toBe(
      glyphOf("hero").requested,
    );
    const step = draw(IconTile, { label: "2", size: "row" }) as Node;
    expect(text(step)).toBe("2");
    expect(styleOf(step).backgroundColor).toBeDefined();
  }
});

test("a hero icon is a circle on iOS and the 12-sided cookie on Android (AD0-34, ui.md 1.10), each tone its own fill", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const fills = TONES.map((tone) => {
      const tree = draw(HeroIcon, { icon: "space", tone });
      expect(symbols(tree, "space")[0]?.props.size).toBe(
        glyphOf("hero").requested,
      );
      return heroFill(tree, kind);
    });
    expect(new Set(fills).size).toBe(3);
  }
});

test("a badge is a count only: none draws nothing, a large one is capped, and it speaks only when labelled", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    expect(draw(Badge, { count: 0 })).toBeNull();
    const capped = draw(Badge, { count: 1200 }) as Node;
    expect(text(capped)).toBe(badgeCap(1200));
    expect(styleOf(capped).backgroundColor).toBe(env.theme.color.accent.fill);
    expect(capped.props.accessible).toBe(false);
    const named = draw(Badge, { count: 3, accessibilityLabel: "3 unread" });
    expect((named as Node).props.accessibilityLabel).toBe("3 unread");
  }
});

test("a network badge and a logo say the network's name from lib/network, unless decorative", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const badge = draw(NetworkBadge, { network: "facebook_messenger" }) as Node;
    expect(badge.props.accessibilityLabel).toBe("Messenger");
    expect(logos(badge)).toEqual(["facebook_messenger"]);
    const quiet = draw(NetworkBadge, {
      network: "whatsapp",
      decorative: true,
    }) as Node;
    expect(quiet.props.accessible).toBe(false);
    const sizes = (["inline", "row", "hero"] as const).map((size) => {
      const logo = draw(BrandLogo, { network: "whatsapp", size }) as Node;
      expect(logo.props.accessibilityLabel).toBe("WhatsApp");
      return nodes(logo, "Svg")[0]?.props.width;
    });
    expect(sizes).toEqual([
      // Beside words a logo is 1em of body words, as a glyph of the same role.
      glyphOf("body").box,
      env.theme.size.tile.row,
      env.theme.size.tile.hero,
    ]);
  }
});

test("a Space icon is its glyph on its colour, its initials without one; Android draws the 9-sided cookie", () => {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    const role = marks(env.theme).avatar.chatRow;
    const look = { icon: "work", tone: 1 };
    const tree = draw(SpaceIcon, { look, name: "Work", size: "chatRow" });
    expect(symbols(tree, "work")[0]?.props.size).toBe(role.glyph);
    const fill = env.theme.spaceIconTints[1]?.background;
    const shapes = nodes(tree, "Path");
    if (kind === "android") {
      expect(shapes[0]?.props).toMatchObject({
        d: SHAPE_PATHS.cookie9Sided,
        fill,
      });
    } else {
      expect(shapes).toHaveLength(0);
      expect(filled(tree, fill)).toHaveLength(1);
    }
    const initials = draw(SpaceIcon, {
      look: null,
      name: "School friends",
      size: "list",
    });
    expect(text(initials)).toBe("SF");
  }
});
