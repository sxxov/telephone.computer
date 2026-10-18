import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Avatar } from "../components/Avatar";
import { BrandLogo } from "../components/BrandLogo";
import { ExpressiveShape } from "../components/ExpressiveShape";
import { Icon } from "../components/Icon";
import { IconTile } from "../components/IconTile";
import { PlainRow, RowGap } from "../components/PlainRow";
import { SectionHeader } from "../components/SectionHeader";
import { SHAPE_PATHS, type ShapeName } from "../components/shapeArt";
import { Text } from "../components/Text";
import type { TextRole } from "../theme/scale";
import { useTheme } from "../theme/useTheme";

const NOTHING = () => undefined;
const NETWORKS: readonly SourceNetwork[] = [
  "whatsapp",
  "instagram",
  "facebook_messenger",
];
const ROLES: readonly TextRole[] = [
  "display",
  "largeTitle",
  "title",
  "headline",
  "body",
  "callout",
  "tab",
  "caption",
  "micro",
];

/** Material 3 Expressive's shapes, each with its name. */
function Shapes() {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
      {(Object.keys(SHAPE_PATHS) as ShapeName[]).map((name: ShapeName) => (
        <View key={name} style={{ width: 72, alignItems: "center", gap: 4 }}>
          <ExpressiveShape shape={name} size={56} fill={theme.tokens.accent}>
            <Icon name="memory" color="accentForeground" />
          </ExpressiveShape>
          <Text role="micro" color="mutedForeground" numberOfLines={1}>
            {name}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** The avatar and icon container shapes by role (ui.md 1.10), and centring of glyphs in them. */
function Containers() {
  const theme = useTheme();
  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <Avatar name="Aisha Rahman" size={56} shape={{ role: "person" }} />
        <Avatar
          name="Badminton Club"
          size={56}
          shape={{ role: "group" }}
          network="whatsapp"
        />
        <Avatar name="Falcon team" size={56} shape={{ role: "space" }} />
        <ExpressiveShape
          shape={{ role: "selected" }}
          size={56}
          fill={theme.tokens.primary}
        >
          <Icon name="check" color="primaryForeground" />
        </ExpressiveShape>
        <Avatar
          name=""
          size={56}
          photo={<Icon name="person" size={24} color="mutedForeground" />}
        />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <IconTile icon="exit" tone="destructive" />
        <IconTile icon="add" tone="tint" />
        <IconTile icon="check" tone="muted" />
        <IconTile icon="phone" tone="neutral" />
        <IconTile icon="memory" size={56} shape={{ role: "hero" }} />
        <IconTile icon="people" size={56} shape="sunny" />
        <IconTile label="2" round />
      </View>
    </View>
  );
}

/** The linked apps' real logos (C137): full colour, as tiles and as the badge on an avatar. */
function Logos() {
  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        {NETWORKS.map((network: SourceNetwork) => (
          <BrandLogo key={network} network={network} size={56} label />
        ))}
        {NETWORKS.map((network: SourceNetwork) => (
          <BrandLogo key={`small-${network}`} network={network} size={24} />
        ))}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        {NETWORKS.map((network: SourceNetwork) => (
          <Avatar
            key={network}
            name="Project Falcon"
            size={52}
            network={network}
          />
        ))}
      </View>
    </View>
  );
}

/** An M3 Expressive segmented list group: leading icon or avatar, one to two lines, trailing chevron. */
function SegmentedList() {
  const theme = useTheme();
  const count = 4;
  return (
    <View style={{ marginHorizontal: -theme.space.lg }}>
      <PlainRow
        segment={{ index: 0, count }}
        title="WhatsApp"
        subtitle="+60 12-345 6789"
        leading={<BrandLogo network="whatsapp" size={40} />}
        onPress={NOTHING}
      />
      <RowGap segmented />
      <PlainRow
        segment={{ index: 1, count }}
        prominent
        title="Aisha Rahman"
        leading={<Avatar name="Aisha Rahman" size={40} />}
        onPress={NOTHING}
      />
      <RowGap segmented />
      <PlainRow
        segment={{ index: 2, count }}
        title="Muted chats"
        subtitle="2 chats"
        chevron
        leading={<IconTile icon="mute" tone="tint" />}
        onPress={NOTHING}
      />
      <RowGap segmented />
      <PlainRow
        segment={{ index: 3, count }}
        tinted
        title="Link a chat app"
        leading={<IconTile icon="add" tone="tint" />}
        onPress={NOTHING}
      />
    </View>
  );
}

/** Every text role, at its size. */
function TypeScale() {
  return (
    <View style={{ gap: 4 }}>
      {ROLES.map((role: TextRole) => (
        <Text key={role} role={role} numberOfLines={1}>
          {role === "display" ? "1,000,000" : `${role} · Space Details`}
        </Text>
      ))}
    </View>
  );
}

/**
 * The Material 3 Expressive part of the catalogue (ui.md 1.10): the shapes,
 * the linked apps' logos, icon containers and avatars, a segmented list group
 * and the type scale. iOS draws the same primitives its own way.
 */
export function ExpressiveCatalogue() {
  return (
    <>
      <SectionHeader title="Type scale" />
      <TypeScale />
      <SectionHeader title="List group" />
      <SegmentedList />
      <SectionHeader title="Icon containers and avatars" />
      <Containers />
      <SectionHeader title="Linked app logos" />
      <Logos />
      <SectionHeader title="Expressive shapes" />
      <Shapes />
    </>
  );
}
