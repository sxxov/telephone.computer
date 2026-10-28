import {
  Avatar,
  Badge,
  BrandLogo,
  HeroIcon,
  IconTile,
  NetworkBadge,
  SpaceIcon,
  SpaceIconPicker,
  type AvatarProps,
  type BadgeProps,
  type BrandLogoProps,
  type HeroIconProps,
  type IconTileProps,
  type NetworkBadgeProps,
  type SpaceIconPickerProps,
  type SpaceIconProps,
} from "../../index";
import { useEffect, useState } from "react";
import { Cluster, NOTHING, Variant, Variants } from "../Demo";
import { SAMPLE_PICTURE } from "../sampleImage";

const AVATAR_SIZES: readonly AvatarProps["size"][] = [
  "bar",
  "inline",
  "list",
  "chatRow",
  "strip",
  "header",
];

const MARKED: readonly (AvatarProps & { variant: string })[] = [
  {
    variant: "Photo, with its network",
    name: "Aisha Rahman",
    size: "chatRow",
    photo: SAMPLE_PICTURE,
    badge: "whatsapp",
  },
  {
    variant: "Removable (the picked strip)",
    name: "Aisha Rahman",
    size: "strip",
    onRemove: NOTHING,
  },
  {
    variant: "Removable, with its network",
    name: "Ben Ong",
    size: "strip",
    badge: "facebook_messenger",
    onRemove: NOTHING,
  },
  {
    variant: "Add badge (R3-47)",
    name: "Aisha Rahman",
    size: "header",
    addBadge: true,
  },
  {
    variant: "Photo that does not load: the monogram",
    name: "Chen Wei",
    size: "list",
    photo: "file:///nothing-here.jpg",
  },
  {
    variant: "No name yet (an account without one): the person glyph",
    name: "",
    size: "header",
    addBadge: true,
  },
  {
    variant: "A bare number: the person glyph",
    name: "+60 12-345 6789",
    size: "chatRow",
    badge: "whatsapp",
  },
];

/** How long the photo is on its way in the loading variant. */
const PHOTO_ARRIVES_MS = 2500;

/** An avatar whose photo is being read: the plate with no initials, then the photo in its place (never initials, then the photo). */
function ArrivingAvatars(props: r<{ size: AvatarProps["size"] }>) {
  const [photo, setPhoto] = useState<string | undefined>(undefined);
  useEffect(() => {
    const timer = setTimeout(() => setPhoto(SAMPLE_PICTURE), PHOTO_ARRIVES_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Cluster>
      <Avatar
        name="Project Falcon"
        size={props.size}
        photoPending={photo === undefined}
        {...(photo === undefined ? {} : { photo })}
      />
      <Avatar
        name="Tan family"
        size={props.size}
        kind="group"
        photoPending={photo === undefined}
        {...(photo === undefined ? {} : { photo })}
      />
    </Cluster>
  );
}

export function AvatarPage() {
  return (
    <Variants>
      <Variant name="A photo on its way (2.5 s): no initials meanwhile, then the photo fades in over the plate">
        <ArrivingAvatars size="chatRow" />
      </Variant>
      {AVATAR_SIZES.map((size) => (
        <Variant key={size} name={size}>
          <Cluster>
            <Avatar name="Aisha Rahman" size={size} />
            <Avatar name="Ben" size={size} badge="instagram" />
            <Avatar name="Mum" size={size} badge="whatsapp" />
            <Avatar
              name="Study group"
              size={size}
              photo={SAMPLE_PICTURE}
              badge="facebook_messenger"
            />
            <Avatar name="Tan family" size={size} kind="group" />
            <Avatar
              name="Project Falcon"
              size={size}
              kind="group"
              photo={SAMPLE_PICTURE}
              badge="whatsapp"
            />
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

const TONES: readonly NonNullable<IconTileProps["tone"]>[] = [
  "neutral",
  "accent",
  "destructive",
];

const TILES: readonly (IconTileProps & { name: string })[] = [
  { name: "Row, a step's number", label: "2", size: "row" },
  { name: "Hero, neutral", icon: "space", size: "hero", tone: "neutral" },
  { name: "Hero, accent", icon: "space", size: "hero", tone: "accent" },
];

export function IconTilePage() {
  return (
    <Variants>
      {TONES.map((tone) => (
        <Variant key={tone} name={`Row, ${tone}`}>
          <Cluster>
            <IconTile icon="bell" size="row" tone={tone} />
            <IconTile icon="invite" size="row" tone={tone} />
            <IconTile icon="trash" size="row" tone={tone} />
          </Cluster>
        </Variant>
      ))}
      {TILES.map(({ name, ...tile }) => (
        <Variant key={name} name={name}>
          <IconTile {...tile} />
        </Variant>
      ))}
    </Variants>
  );
}

const HEROES: readonly (HeroIconProps & { name: string })[] = [
  { name: "Neutral (default)", icon: "space" },
  { name: "Accent", icon: "space", tone: "accent" },
  { name: "Destructive", icon: "alert", tone: "destructive" },
  { name: "A plan", icon: "people" },
  { name: "A gift", icon: "gift" },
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
  { name: "None: nothing drawn", count: 0 },
];

export function BadgePage() {
  return (
    <Variants>
      {BADGES.map(({ name, ...badge }) => (
        <Variant key={name} name={name}>
          <Badge {...badge} />
        </Variant>
      ))}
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
      <Variant name="On its own">
        <Cluster>
          {NETWORKS.map((network) => (
            <NetworkBadge key={network} network={network} />
          ))}
        </Cluster>
      </Variant>
      <Variant name="At an avatar's corner (Avatar badge)">
        <Cluster>
          {NETWORKS.map((network) => (
            <Avatar key={network} name="Aisha" size="list" badge={network} />
          ))}
        </Cluster>
      </Variant>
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
  { variant: "Initials", look: null, name: "School friends", size: "list" },
  {
    variant: "Chat row size",
    look: { icon: "school", tone: 0 },
    name: "School",
    size: "chatRow",
  },
  {
    variant: "Header size",
    look: { icon: "travel", tone: 4 },
    name: "Travel",
    size: "header",
  },
  {
    variant: "The (+): its icon can be set (R3-47)",
    look: { icon: "camera", tone: null },
    name: "Family",
    size: "header",
    addBadge: true,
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

const GLYPHS: SpaceIconPickerProps["glyphs"] = [
  { key: "space", icon: "space", label: "Layers" },
  { key: "home", icon: "home", label: "Home" },
  { key: "heart", icon: "heart", label: "Heart" },
  { key: "work", icon: "work", label: "Briefcase" },
  { key: "school", icon: "school", label: "School" },
  { key: "star", icon: "star", label: "Star" },
];
const COLORS: SpaceIconPickerProps["colors"] = [
  { key: "blue", tone: 0, label: "Blue" },
  { key: "orange", tone: 1, label: "Orange" },
  { key: "green", tone: 2, label: "Green" },
  { key: "purple", tone: 3, label: "Purple" },
  { key: "red", tone: 4, label: "Red" },
  { key: "teal", tone: 5, label: "Teal" },
];

/** One picker the page's person can use: none chosen until they press it. */
function Picker(props: r<{ initial: SpaceIconPickerProps["value"] }>) {
  const [value, setValue] = useState(props.initial);
  return (
    <SpaceIconPicker
      name="Family"
      glyphs={GLYPHS}
      colors={COLORS}
      value={value}
      onChange={setValue}
    />
  );
}

export function SpaceIconPickerPage() {
  return (
    <Variants>
      <Variant name="None chosen: the camera with the (+), which starts choosing">
        <Picker initial={null} />
      </Variant>
      <Variant name="Chosen: its colour and glyph to change, or Remove icon">
        <Picker initial={{ glyph: "heart", color: "orange" }} />
      </Variant>
    </Variants>
  );
}
