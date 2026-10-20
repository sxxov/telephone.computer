import { useState } from "react";
import { View } from "react-native";
import { Chip } from "../../components/Chip";
import { ExpressiveShape } from "../../components/ExpressiveShape";
import { Icon } from "../../components/Icon";
import { IconPicker, type IconChoice } from "../../components/IconPicker";
import { IconTile } from "../../components/IconTile";
import { NetworkBadge } from "../../components/NetworkBadge";
import { Sparkle } from "../../components/Sparkle";
import { SpaceIcon } from "../../components/SpaceIcon";
import { SHAPE_PATHS, type ShapeName } from "../../components/shapeArt";
import { Text } from "../../components/Text";
import { ICONS, type IconName } from "../../icons";
import { useTheme } from "../../theme/useTheme";
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";

const GLYPHS = [
  { key: "space", icon: "space", label: "Layers" },
  { key: "home", icon: "home", label: "Home" },
  { key: "heart", icon: "heart", label: "Heart" },
  { key: "work", icon: "work", label: "Briefcase" },
  { key: "school", icon: "school", label: "School" },
  { key: "star", icon: "star", label: "Star" },
] as const;
const COLORS = [
  { key: "blue", tone: 0, label: "Blue" },
  { key: "orange", tone: 1, label: "Orange" },
  { key: "green", tone: 2, label: "Green" },
  { key: "purple", tone: 3, label: "Purple" },
  { key: "red", tone: 4, label: "Red" },
  { key: "teal", tone: 5, label: "Teal" },
] as const;

export function IconPage() {
  return (
    <Variants>
      <Variant name="Sizes: 16, 20 (default), 24, 32">
        <Cluster>
          {[16, 20, 24, 32].map((size: number) => (
            <Icon key={size} name="memory" size={size} color="primary" />
          ))}
        </Cluster>
      </Variant>
      <Variant name="Colours: foreground, muted, destructive, primary">
        <Cluster>
          <Icon name="bell" color="foreground" />
          <Icon name="bell" color="mutedForeground" />
          <Icon name="bell" color="destructive" />
          <Icon name="bell" color="primary" />
        </Cluster>
      </Variant>
      <Variant name="Named for a screen reader (label)">
        <Icon name="warning" color="destructive" label="Needs attention" />
      </Variant>
      <Variant name="Every icon of the table">
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {(Object.keys(ICONS) as IconName[]).map((name: IconName) => (
            <View
              key={name}
              style={{ width: 64, alignItems: "center", gap: 4 }}
            >
              <Icon name={name} color="primary" />
              <Text role="micro" color="mutedForeground" numberOfLines={1}>
                {name}
              </Text>
            </View>
          ))}
        </View>
      </Variant>
    </Variants>
  );
}

export function IconTilePage() {
  return (
    <Variants>
      <Variant name="Tones: tint (default), destructive, muted, neutral">
        <Cluster>
          <IconTile icon="add" />
          <IconTile icon="exit" tone="destructive" />
          <IconTile icon="check" tone="muted" />
          <IconTile icon="phone" tone="neutral" />
        </Cluster>
      </Variant>
      <Variant name="A network's logo, and a Space icon's colours 0 to 5">
        <Cluster>
          <IconTile tone={{ network: "whatsapp" }} icon="whatsapp" />
          <IconTile tone={{ network: "instagram" }} icon="instagram" />
          {[0, 1, 2, 3, 4, 5].map((kind: number) => (
            <IconTile key={kind} icon="bell" tone={{ kind }} />
          ))}
        </Cluster>
      </Variant>
      <Variant name="Round, with a glyph and with a step's number">
        <Cluster>
          <IconTile icon="memory" round />
          <IconTile label="2" round />
          <IconTile label="12" />
        </Cluster>
      </Variant>
      <Variant name="Large (56), with a hero shape on Android">
        <Cluster>
          <IconTile icon="memory" size={56} shape={{ role: "hero" }} />
          <IconTile icon="people" size={56} shape="sunny" />
          <IconTile icon="people" size={56} />
        </Cluster>
        <Note>iOS keeps its rounded tile or circle.</Note>
      </Variant>
    </Variants>
  );
}

export function SpaceIconPage() {
  return (
    <Variants>
      <Variant name="A chosen icon, in colours 0 to 5">
        <Cluster>
          {[0, 1, 2, 3, 4, 5].map((tone: number) => (
            <SpaceIcon
              key={tone}
              look={{ icon: "heart", tone }}
              name="Family"
              size={44}
            />
          ))}
        </Cluster>
      </Variant>
      <Variant name="A colour the app does not know (neutral grey)">
        <SpaceIcon
          look={{ icon: "space", tone: null }}
          name="Family"
          size={44}
        />
      </Variant>
      <Variant name="No icon: the name's first letter, and an empty name">
        <Cluster>
          <SpaceIcon look={null} name="Falcon team" size={44} />
          <SpaceIcon look={null} name="" size={44} />
        </Cluster>
      </Variant>
      <Variant name="Sizes 32 and 72, with the Space shape on Android">
        <Cluster>
          <SpaceIcon
            look={{ icon: "work", tone: 1 }}
            name="Work"
            size={32}
            shape={{ role: "space" }}
          />
          <SpaceIcon
            look={{ icon: "work", tone: 1 }}
            name="Work"
            size={72}
            shape={{ role: "space" }}
          />
        </Cluster>
      </Variant>
    </Variants>
  );
}

export function ExpressiveShapePage() {
  const theme = useTheme();
  return (
    <Variants>
      <Variant name="Every shape">
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {(Object.keys(SHAPE_PATHS) as ShapeName[]).map((name: ShapeName) => (
            <View
              key={name}
              style={{ width: 72, alignItems: "center", gap: 4 }}
            >
              <ExpressiveShape
                shape={name}
                size={56}
                fill={theme.tokens.accent}
              >
                <Icon name="memory" color="accentForeground" />
              </ExpressiveShape>
              <Text role="micro" color="mutedForeground" numberOfLines={1}>
                {name}
              </Text>
            </View>
          ))}
        </View>
      </Variant>
      <Variant name="By role: person, group, space, selected, hero, icon">
        <Cluster>
          {(
            ["person", "group", "space", "selected", "hero", "icon"] as const
          ).map((role) => (
            <ExpressiveShape
              key={role}
              shape={{ role }}
              size={56}
              fill={theme.tokens.primary}
            >
              <Icon name="check" color="primaryForeground" />
            </ExpressiveShape>
          ))}
        </Cluster>
      </Variant>
    </Variants>
  );
}

export function SparklePage() {
  const theme = useTheme();
  return (
    <Variants>
      <Variant name="Memories drawn from the message: one, two, none">
        <Cluster>
          <Sparkle count={1} />
          <Sparkle count={2} />
          <Sparkle count={0} />
        </Cluster>
      </Variant>
      <Variant name="On an outgoing bubble (onBubble)">
        <View
          style={{
            alignSelf: "flex-start",
            padding: theme.space.md,
            backgroundColor: theme.tokens.bubbleOut,
          }}
        >
          <Sparkle count={1} tone="onBubble" />
        </View>
      </Variant>
      <Variant name="On a fixed fill, a photo's pill (onFixed)">
        <View
          style={{
            alignSelf: "flex-start",
            padding: theme.space.md,
            backgroundColor: theme.tokens.mutedForeground,
          }}
        >
          <Sparkle count={2} tone="onFixed" />
        </View>
      </Variant>
      <Variant name="Pressable (opens the memories)">
        <Sparkle count={1} onPress={NOTHING} />
      </Variant>
    </Variants>
  );
}

export function ChipPage() {
  return (
    <Variants>
      <Variant name="Neutral (default) and tint">
        <Cluster>
          <Chip label="Project Falcon · Oct 19" />
          <Chip label="Yours" tone="tint" />
        </Cluster>
      </Variant>
      <Variant name="Strong">
        <Cluster>
          <Chip label="Yours" tone="tint" strong />
          <Chip label="Muted" strong />
        </Cluster>
      </Variant>
      <Variant name="With a leading mark">
        <Chip
          label="WhatsApp"
          leading={<NetworkBadge network="whatsapp" decorative />}
        />
      </Variant>
      <Variant name="Long text">
        <Chip label="Office Q4 launch planning committee and its sub-teams" />
      </Variant>
    </Variants>
  );
}

export function IconPickerPage() {
  const [value, setValue] = useState<IconChoice | null>({
    glyph: "heart",
    color: "orange",
  });
  return (
    <Variants>
      <Variant name="Chosen, with the Space shape on Android (change it)">
        <IconPicker
          name="Family"
          glyphs={GLYPHS}
          colors={COLORS}
          value={value}
          onChange={setValue}
          shape={{ role: "space" }}
        />
      </Variant>
      <Variant name="None chosen: the name's letter">
        <IconPicker
          name="Falcon team"
          glyphs={GLYPHS}
          colors={COLORS}
          value={null}
          onChange={NOTHING}
          size={80}
        />
      </Variant>
    </Variants>
  );
}
