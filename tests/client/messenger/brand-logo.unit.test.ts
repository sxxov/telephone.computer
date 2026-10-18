import { expect, test } from "bun:test";
import {
  draw,
  env,
  load,
  loadSource,
  nodes,
  styleOf,
  symbols,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { BRAND_COLORS } from "../../../packages/client/messenger/src/ui/theme/tokens";

// The linked apps' own logos (C137): WhatsApp, Instagram and Messenger as
// vector art, on Link Apps, Importing and the first run's pictures, in the
// place of the generic glyph tiles. DR-03 drew them with a local stand-in; the
// screens now draw the kit's BrandLogo (DR-01).

const BrandLogo = await load("components/BrandLogo.tsx", "BrandLogo");
const InboxArt = await loadSource(
  "features/auth/components/Illustrations.tsx",
  "InboxArt",
);

const NETWORKS = ["whatsapp", "instagram", "facebook_messenger"] as const;
const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];

/** Every colour the art is filled or stroked with, gradient stops included. */
const paints = (tree: unknown) => [
  ...["Path", "Rect", "Circle"].flatMap((type) =>
    nodes(tree, type).flatMap((node: r<Node>) =>
      [node.props.fill, node.props.stroke].filter(
        (paint) => paint !== undefined && paint !== "none",
      ),
    ),
  ),
  ...nodes(tree, "Stop").map((node: r<Node>) => node.props.stopColor),
];

test("each app's logo is its own shape in the brand's own colours, the same in every appearance, at the size asked (the kit's BrandLogo, DR-01)", () => {
  const expected = {
    whatsapp: [BRAND_COLORS.whatsapp, BRAND_COLORS.white],
    instagram: [...BRAND_COLORS.instagram, BRAND_COLORS.white, "url(#brand)"],
    facebook_messenger: [
      ...BRAND_COLORS.messenger,
      BRAND_COLORS.white,
      "url(#brand)",
    ],
  } as const;
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const network of NETWORKS) {
      const tree = draw(BrandLogo, { network, size: 40 });
      const [svg] = nodes(tree, "Svg");
      expect(svg?.props).toMatchObject({ width: 40, height: 40 });
      // WhatsApp's green edge reaches past the ring, so its box has room around it.
      expect(svg?.props.viewBox).toBe(
        network === "whatsapp" ? "-1.2 -1.2 26.4 26.4" : "0 0 24 24",
      );
      expect(new Set(paints(tree))).toEqual(new Set(expected[network]));
      // Real art, never the generic glyph of the icon table.
      expect(symbols(tree, "whatsapp")).toHaveLength(0);
    }
  }
});

test("beside the app's name the logo is decoration; alone it names the app", () => {
  useThemeKind("android");
  const [quiet] = nodes(
    draw(BrandLogo, { network: "instagram", size: 24 }),
    "View",
  );
  expect(quiet?.props.accessibilityElementsHidden).toBe(true);
  const [named] = nodes(
    draw(BrandLogo, {
      network: "facebook_messenger",
      size: 24,
      label: true,
    }),
    "View",
  );
  expect(named?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "image",
    accessibilityLabel: "Messenger",
  });
});

test("How It Works shows the three apps' real logos over the list, and each chat in it carries its app's badge on a neutral avatar", () => {
  useThemeKind("ios");
  env.window.width = 390;
  const scale = Math.min(1.2, (390 - 40) / 350);
  const tree = draw(InboxArt, {});
  const logos = nodes(tree, "Svg");
  // Three logos over the list, and a badge on each of the three chats.
  expect(logos).toHaveLength(6);
  expect(logos.slice(0, 3).map((svg) => svg.props.width)).toEqual([
    44 * scale,
    44 * scale,
    44 * scale,
  ]);
  for (const glyph of ["whatsapp", "instagram", "messenger"] as const)
    expect(symbols(tree, glyph)).toHaveLength(0);
  // The chats' avatars are the neutral monogram grey (C135), not the apps' colours.
  const avatars = nodes(tree, "View").filter(
    (node) => styleOf(node).backgroundColor === env.theme.avatar.background,
  );
  expect(avatars).toHaveLength(3);
});
