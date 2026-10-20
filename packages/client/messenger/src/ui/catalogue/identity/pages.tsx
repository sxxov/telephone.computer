import {
  Avatar,
  Badge,
  BrandLogo,
  HeroIcon,
  IconTile,
  NetworkBadge,
  SpaceIcon,
  type AvatarProps,
  type BadgeProps,
  type BrandLogoProps,
  type HeroIconProps,
  type IconTileProps,
  type NetworkBadgeProps,
  type SpaceIconProps,
} from "../../index";
import { Cluster, NOTHING, Variant, Variants } from "../Demo";

const AVATAR_SIZES: readonly AvatarProps["size"][] = [
  "inline",
  "list",
  "chatRow",
  "strip",
  "header",
];

const MARKED: readonly (AvatarProps & { variant: string })[] = [
  {
    variant: "Removable",
    name: "Aisha Rahman",
    size: "strip",
    onRemove: NOTHING,
  },
  {
    variant: "Add badge",
    name: "Aisha Rahman",
    size: "header",
    addBadge: true,
  },
];

export function AvatarPage() {
  return (
    <Variants>
      {AVATAR_SIZES.map((size) => (
        <Variant key={size} name={size}>
          <Cluster>
            <Avatar name="Aisha Rahman" size={size} />
            <Avatar name="Ben" size={size} seed="ben" badge="instagram" />
          </Cluster>
        </Variant>
      ))}
      {MARKED.map(({ variant, ...avatar }) => (
        <Variant key={variant} name={variant}>
          <Avatar {...avatar} />
        </Variant>
      ))}
    </Variants>
  );
}

const TILES: readonly (IconTileProps & { name: string })[] = [
  { name: "Row, neutral", icon: "bell", size: "row" },
  { name: "Row, accent", icon: "invite", size: "row", tone: "accent" },
  { name: "Row, destructive", icon: "trash", size: "row", tone: "destructive" },
  { name: "Row, a step's number", label: "2", size: "row" },
  { name: "Hero", icon: "space", size: "hero", tone: "accent" },
];

export function IconTilePage() {
  return (
    <Variants>
      {TILES.map(({ name, ...tile }) => (
        <Variant key={name} name={name}>
          <IconTile {...tile} />
        </Variant>
      ))}
    </Variants>
  );
}

const HEROES: readonly (HeroIconProps & { name: string })[] = [
  { name: "Accent (default)", icon: "space" },
  { name: "Neutral", icon: "memory", tone: "neutral" },
  { name: "Destructive", icon: "warning", tone: "destructive" },
];

export function HeroIconPage() {
  return (
    <Variants>
      {HEROES.map(({ name, ...hero }) => (
        <Variant key={name} name={name}>
          <HeroIcon {...hero} />
        </Variant>
      ))}
    </Variants>
  );
}

const BADGES: readonly (BadgeProps & { name: string })[] = [
  { name: "One", count: 1 },
  { name: "Many", count: 42, accessibilityLabel: "42 unread" },
  { name: "Capped", count: 1200 },
];

export function BadgePage() {
  return (
    <Variants>
      <Cluster>
        {BADGES.map(({ name, ...badge }) => (
          <Variant key={name} name={name}>
            <Badge {...badge} />
          </Variant>
        ))}
      </Cluster>
    </Variants>
  );
}

const NETWORKS: readonly NetworkBadgeProps["network"][] = [
  "whatsapp",
  "instagram",
  "facebook_messenger",
];

export function NetworkBadgePage() {
  return (
    <Variants>
      <Cluster>
        {NETWORKS.map((network) => (
          <NetworkBadge key={network} network={network} />
        ))}
      </Cluster>
    </Variants>
  );
}

const LOGO_SIZES: readonly BrandLogoProps["size"][] = ["inline", "row", "hero"];

export function BrandLogoPage() {
  return (
    <Variants>
      {LOGO_SIZES.map((size) => (
        <Variant key={size} name={size}>
          <Cluster>
            {NETWORKS.map((network) => (
              <BrandLogo key={network} network={network} size={size} />
            ))}
          </Cluster>
        </Variant>
      ))}
    </Variants>
  );
}

const SPACES: readonly (SpaceIconProps & { variant: string })[] = [
  {
    variant: "Glyph on its colour",
    look: { icon: "work", tone: 2 },
    name: "Work",
    size: "list",
  },
  {
    variant: "Glyph, no colour",
    look: { icon: "home", tone: null },
    name: "Family",
    size: "list",
  },
  { variant: "Initial", look: null, name: "School", size: "list" },
  {
    variant: "Header size",
    look: { icon: "travel", tone: 4 },
    name: "Travel",
    size: "header",
  },
];

export function SpaceIconPage() {
  return (
    <Variants>
      {SPACES.map(({ variant, ...space }) => (
        <Variant key={variant} name={variant}>
          <SpaceIcon {...space} />
        </Variant>
      ))}
    </Variants>
  );
}
