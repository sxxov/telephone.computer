import { folderContract, noop } from "./ui-kit.support";

// RFC §7.6: Avatar, IconTile, HeroIcon, Badge; and NetworkBadge, BrandLogo, SpaceIcon (§5.1).
const RFC = [
  "Avatar",
  "Badge",
  "BrandLogo",
  "HeroIcon",
  "IconTile",
  "NetworkBadge",
  "SpaceIcon",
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
});
