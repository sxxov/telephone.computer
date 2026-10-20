import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { Avatar } from "../../components/Avatar";
import { BrandLogo } from "../../components/BrandLogo";
import { IconTile } from "../../components/IconTile";
import { ListSegment } from "../../components/ListSegment";
import { PlainRow, RowGap } from "../../components/PlainRow";
import { SectionHeader } from "../../components/SectionHeader";
import { Text } from "../../components/Text";
import { ToggleRow } from "../../components/ToggleRow";
import type { TextRole } from "../../theme/scale";
import { useTheme } from "../../theme/useTheme";
import { Cluster, NOTHING, Variant, Variants } from "../Demo";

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
const LONG_TITLE =
  "Office Q4 launch planning committee and the sub-teams that report to it";
const LONG_NOTE =
  "Ben said the client moved the review to Friday, so the slides are due Thursday and the rest of the schedule slides a day with them.";

/** Rows run edge to edge in a list, so a page draws them past its side padding. */
function Bleed(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View style={{ marginHorizontal: -theme.space.lg }}>{props.children}</View>
  );
}

/** Four rows as the segments of one group: the first and last with large corners, 2 dp between them. */
function SegmentedGroup() {
  return (
    <>
      <PlainRow
        segment={{ index: 0, count: 4 }}
        title="WhatsApp"
        subtitle="+60 12-345 6789"
        leading={<BrandLogo network="whatsapp" size={40} />}
        onPress={NOTHING}
      />
      <RowGap segmented />
      <PlainRow
        segment={{ index: 1, count: 4 }}
        prominent
        title="Aisha Rahman"
        leading={<Avatar name="Aisha Rahman" size={40} />}
        onPress={NOTHING}
      />
      <RowGap segmented />
      <PlainRow
        segment={{ index: 2, count: 4 }}
        title="Muted chats"
        subtitle="2 chats"
        chevron
        leading={<IconTile icon="mute" tone="tint" />}
        onPress={NOTHING}
      />
      <RowGap segmented />
      <PlainRow
        segment={{ index: 3, count: 4 }}
        tinted
        title="Link a chat app"
        leading={<IconTile icon="add" tone="tint" />}
        onPress={NOTHING}
      />
    </>
  );
}

export function PlainRowPage() {
  return (
    <Variants>
      <Variant name="Title, subtitle, a logo, a chevron">
        <Bleed>
          <PlainRow
            title="WhatsApp"
            subtitle="+60 12-345 6789"
            chevron
            divider="icon"
            leading={
              <IconTile icon="whatsapp" tone={{ network: "whatsapp" }} />
            }
            onPress={NOTHING}
          />
        </Bleed>
      </Variant>
      <Variant name="Title only, and tinted (an action)">
        <Bleed>
          <PlainRow title="Muted chats" divider="icon" onPress={NOTHING} />
          <PlainRow
            tinted
            title="Link a chat app"
            chevron
            divider="icon"
            leading={<IconTile icon="add" tone="tint" />}
            onPress={NOTHING}
          />
        </Bleed>
      </Variant>
      <Variant name="Prominent (a person or chat)">
        <Bleed>
          <PlainRow
            prominent
            title="Tan family"
            subtitle="Instagram"
            leading={<Avatar name="Tan family" size={40} />}
            onPress={NOTHING}
          />
        </Bleed>
      </Variant>
      <Variant name="Disabled">
        <Bleed>
          <PlainRow
            disabled
            title="WhatsApp"
            subtitle="Linking…"
            leading={
              <IconTile icon="whatsapp" tone={{ network: "whatsapp" }} />
            }
            onPress={NOTHING}
          />
        </Bleed>
      </Variant>
      <Variant name="Long title and subtitle">
        <Bleed>
          <PlainRow
            prominent
            title={LONG_TITLE}
            subtitle={LONG_NOTE}
            chevron
            leading={<Avatar name={LONG_TITLE} size={40} />}
            onPress={NOTHING}
          />
        </Bleed>
      </Variant>
      <Variant name="A segmented group, as Android draws it (iOS ignores segment)">
        <Bleed>
          <SegmentedGroup />
        </Bleed>
      </Variant>
    </Variants>
  );
}

export function ListSegmentPage() {
  return (
    <Variants>
      <Variant name="A group of three: first, middle, last">
        <Bleed>
          <ListSegment first last={false} divider="icon">
            <PlainRow title="Recent searches" onPress={NOTHING} />
          </ListSegment>
          <ListSegment first={false} last={false} divider="icon">
            <PlainRow title="Falcon launch date" onPress={NOTHING} />
          </ListSegment>
          <ListSegment first={false} last divider="none">
            <PlainRow
              title="View all recent searches…"
              tinted
              chevron
              onPress={NOTHING}
            />
          </ListSegment>
        </Bleed>
      </Variant>
      <Variant name="A group of one">
        <Bleed>
          <ListSegment first last divider="none">
            <PlainRow title="Only row" onPress={NOTHING} />
          </ListSegment>
        </Bleed>
      </Variant>
      <Variant name="Bleed (a sheet that pads its content itself)">
        <ListSegment first last divider="none" bleed>
          <PlainRow title="Edge to edge" onPress={NOTHING} />
        </ListSegment>
      </Variant>
    </Variants>
  );
}

export function ToggleRowPage() {
  const [on, setOn] = useState(true);
  return (
    <Variants>
      <Variant name="On (tap to change), with a leading tile">
        <ToggleRow
          label="Show sender and message preview"
          value={on}
          onValueChange={setOn}
          leading={<IconTile icon="bell" tone={{ kind: 1 }} />}
        />
      </Variant>
      <Variant name="Off, with supporting text (Android)">
        <ToggleRow
          label="Show previews"
          subtitle="Notifications show who wrote and the start of the message."
          value={false}
          onValueChange={NOTHING}
        />
      </Variant>
      <Variant name="Disabled: on, off">
        <ToggleRow
          label="Show previews"
          value
          disabled
          onValueChange={NOTHING}
        />
        <ToggleRow
          label="Show previews"
          value={false}
          disabled
          onValueChange={NOTHING}
        />
      </Variant>
      <Variant name="Long label">
        <ToggleRow
          label="Show the sender and the start of the message in every notification, including on the lock screen"
          value
          onValueChange={NOTHING}
        />
      </Variant>
    </Variants>
  );
}

export function SectionHeaderPage() {
  return (
    <Variants>
      <Variant name="Title">
        <SectionHeader title="Recent searches" />
      </Variant>
      <Variant name="With a glyph">
        <SectionHeader title="Memories" icon="memory" />
      </Variant>
      <Variant name="Long title">
        <SectionHeader title="Messages from the Office Q4 launch planning committee" />
      </Variant>
    </Variants>
  );
}

export function TextPage() {
  const theme = useTheme();
  return (
    <Variants>
      <Variant name="Every role">
        <View style={{ gap: 4 }}>
          {ROLES.map((role: TextRole) => (
            <Text key={role} role={role} numberOfLines={1}>
              {role === "display" ? "1,000,000" : `${role} · Space Details`}
            </Text>
          ))}
        </View>
      </Variant>
      <Variant name="Strong, struck through, mono, centred">
        <Cluster>
          <Text role="body" strong>
            Strong
          </Text>
          <Text role="body" strike>
            Struck
          </Text>
          <Text role="body" mono>
            482 913
          </Text>
          <Text role="body" center>
            Centred
          </Text>
        </Cluster>
      </Variant>
      <Variant name="Colours: foreground, muted, primary, destructive">
        <Cluster>
          <Text role="body">Foreground</Text>
          <Text role="body" color="mutedForeground">
            Muted
          </Text>
          <Text role="body" color="primary">
            Primary
          </Text>
          <Text role="body" color="destructive">
            Destructive
          </Text>
        </Cluster>
      </Variant>
      <Variant name="Long text, and one line with an ellipsis">
        <Text role="body">{LONG_NOTE}</Text>
        <Text role="body" numberOfLines={1}>
          {LONG_NOTE}
        </Text>
      </Variant>
      <Variant name="A tint, for a person's name">
        <Text role="headline" tint={theme.avatar.text}>
          Aisha Rahman
        </Text>
      </Variant>
      <Variant name="Selectable, and a heading">
        <Text role="body" selectable>
          Long-press to select and copy this text.
        </Text>
        <Text role="headline" header>
          A heading
        </Text>
      </Variant>
    </Variants>
  );
}
