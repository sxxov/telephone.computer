import { folderContract, noop } from "./ui-kit.support";

// RFC §7.6: Avatar, IconTile, HeroIcon, Badge; and NetworkBadge, BrandLogo, SpaceIcon (§5.1), and the picker of a
// Space's glyph and colour (UL-25).
const RFC = [
  "Avatar",
  "Badge",
  "BrandLogo",
  "HeroIcon",
  "IconTile",
  "NetworkBadge",
  "SpaceIcon",
  "SpaceIconPicker",
];

folderContract("identity", RFC, {
  Avatar: {
    props: { name: "Aisha", size: "strip", badge: "whatsapp", onRemove: noop },
    shows: "Remove Aisha",
  },
  Badge: { props: { count: 3 }, shows: "3" },
  BrandLogo: { props: { network: "instagram", size: "row" } },
  HeroIcon: { props: { icon: "space" } },
  IconTile: { props: { icon: "bell", size: "row", tone: "accent" } },
  NetworkBadge: { props: { network: "facebook_messenger" } },
  SpaceIcon: {
    props: { look: { icon: "work", tone: 1 }, name: "Work", size: "list" },
  },
  SpaceIconPicker: {
    props: {
      name: "Family",
      glyphs: [{ key: "home", icon: "home", label: "Home" }],
      colors: [{ key: "blue", tone: 0, label: "Blue" }],
      value: { glyph: "home", color: "blue" },
      onChange: noop,
    },
    shows: "Remove icon",
  },
});
