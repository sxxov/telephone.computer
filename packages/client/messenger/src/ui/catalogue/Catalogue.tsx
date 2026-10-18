import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar } from "../components/Avatar";
import { Badge } from "../components/Badge";
import { BottomAction } from "../components/BottomAction";
import { GlassIconButton } from "../components/GlassIconButton";
import { GlassSurface } from "../components/GlassSurface";
import { Icon } from "../components/Icon";
import { IconTile } from "../components/IconTile";
import { Logo } from "../components/Logo";
import { NetworkBadge } from "../components/NetworkBadge";
import { PlainRow } from "../components/PlainRow";
import { PrimaryButton } from "../components/PrimaryButton";
import { RowAction } from "../components/RowAction";
import { SectionHeader } from "../components/SectionHeader";
import { SecondaryButton } from "../components/SecondaryButton";
import { Sparkle } from "../components/Sparkle";
import { TabCarousel } from "../components/TabCarousel";
import { Text } from "../components/Text";
import { ToggleRow } from "../components/ToggleRow";
import { ICONS, type IconName } from "../icons";
import { cornerStyle, corners, innerCorners } from "../theme/radius";
import { ControlsCatalogue } from "./ControlsCatalogue";
import { ExpressiveCatalogue } from "./ExpressiveCatalogue";
import { useTheme } from "../theme/useTheme";

const NOTHING = () => undefined;
const TABS = [
  { key: "all", label: "All", count: 9 },
  { key: "family", label: "Family", count: 7 },
  { key: "work", label: "Work", count: 1 },
] as const;

export type CatalogueProps = {
  tab: string;
  onTab: (key: string) => void;
  toggled: boolean;
  onToggle: (value: boolean) => void;
};

/** A photo bubble: concentric corners, 3 pt inset, with the time pill on the photo. */
function PhotoBubble() {
  const theme = useTheme();
  const { bubble, bubbleTight } = theme.radius;
  const outer = corners({
    topLeft: bubble,
    topRight: bubble,
    bottomRight: bubble,
    bottomLeft: bubbleTight,
  });
  const photo = innerCorners(
    outer,
    3,
    ["topLeft", "topRight", "bottomRight", "bottomLeft"],
    8,
  );
  const pill = innerCorners(photo, 6, ["bottomRight"], 8);
  return (
    <View
      style={[
        { backgroundColor: theme.tokens.bubbleIn, padding: 3, width: 220 },
        cornerStyle(outer),
      ]}
    >
      <View
        style={[
          {
            height: 140,
            backgroundColor: theme.tokens.muted,
            alignItems: "flex-end",
            justifyContent: "flex-end",
            padding: 6,
          },
          cornerStyle(photo),
        ]}
      >
        <View
          style={[
            {
              backgroundColor: theme.tokens.mutedForeground,
              paddingHorizontal: 8,
              paddingVertical: 2,
            },
            cornerStyle(pill),
          ]}
        >
          <Text role="micro" color="primaryForeground">
            9:41
          </Text>
        </View>
      </View>
    </View>
  );
}

function Buttons() {
  return (
    <View style={{ gap: 8 }}>
      <PrimaryButton label="Continue" onPress={NOTHING} />
      <PrimaryButton label="Continue" onPress={NOTHING} disabled />
      <SecondaryButton label="See all plans" onPress={NOTHING} />
      <SecondaryButton
        label="Restore purchase"
        onPress={NOTHING}
        variant="text"
      />
      <SecondaryButton
        label="Delete"
        onPress={NOTHING}
        variant="text"
        destructive
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <GlassIconButton icon="compose" label="Compose" onPress={NOTHING} />
        <GlassIconButton icon="search" label="Search" onPress={NOTHING} />
        <GlassIconButton
          icon="add"
          label="New Space"
          size="small"
          onPress={NOTHING}
        />
      </View>
    </View>
  );
}

function Marks() {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
      <Avatar name="Mum" size={52} network="whatsapp" />
      <Avatar name="Tan family" size={52} network="instagram" />
      <Avatar name="Office Q4 launch" size={52} network="facebook_messenger" />
      <NetworkBadge network="whatsapp" />
      <Badge count={5} />
      <Badge count={120} size="compact" />
      <Badge label="This device" />
      <Sparkle count={1} />
      <Sparkle count={2} />
    </View>
  );
}

function Brand() {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 32 }}>
      <Logo variant="mark" />
      <Logo variant="lockup" size={96} />
    </View>
  );
}

/** The plain list of a virtualized screen, then the controls that sit in a row of their own. */
function Rows(props: r<Pick<CatalogueProps, "toggled" | "onToggle">>) {
  const theme = useTheme();
  return (
    <View>
      <PlainRow
        title="WhatsApp"
        subtitle="+60 12-345 6789"
        chevron
        divider="icon"
        leading={<IconTile icon="whatsapp" tone={{ network: "whatsapp" }} />}
        onPress={NOTHING}
      />
      <PlainRow
        tinted
        title="Link a chat app"
        chevron
        divider="icon"
        leading={<IconTile icon="add" tone="tint" />}
        onPress={NOTHING}
      />
      <PlainRow
        prominent
        title="Tan family"
        subtitle="Instagram"
        leading={<Avatar name="Tan family" size={40} />}
        onPress={NOTHING}
      />
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: theme.space.lg,
        }}
      >
        <Text role="body">Phone added 4 Oct 2026</Text>
        <RowAction label="Revoke" destructive onPress={NOTHING} />
      </View>
      <ToggleRow
        label="Show sender and message preview"
        value={props.toggled}
        onValueChange={props.onToggle}
        leading={<IconTile icon="bell" tone={{ kind: 1 }} />}
      />
    </View>
  );
}

function IconGrid() {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
      {(Object.keys(ICONS) as IconName[]).map((name: IconName) => (
        <View key={name} style={{ width: 64, alignItems: "center", gap: 4 }}>
          <Icon name={name} color="primary" />
          <Text role="micro" color="mutedForeground" numberOfLines={1}>
            {name}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Every primitive on one scrolling page, in the order the design uses them:
 * the live reference for device checks (UI-10) and for screen cards. The bar
 * above it is the stack's, and the page scrolls under it. State comes from
 * the screen around it.
 */
export function Catalogue(props: r<CatalogueProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: theme.tokens.background }}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: theme.space.lg,
          paddingBottom: theme.size.actionInset + insets.bottom + 140,
        }}
      >
        <TabCarousel
          label="Chat views"
          tabs={TABS}
          selected={props.tab}
          onSelect={props.onTab}
          trailing={{ label: "New Space", onPress: NOTHING }}
        />
        <SectionHeader title="Buttons" />
        <Buttons />
        <SectionHeader title="Surfaces" />
        <View
          style={{
            gap: 8,
            padding: 16,
            backgroundColor: theme.tokens.accent,
          }}
        >
          <GlassSurface radius={theme.radius.capsule} layout={{ height: 44 }} />
        </View>
        <SectionHeader title="Marks" />
        <Marks />
        <SectionHeader title="Brand" />
        <Brand />
        <ExpressiveCatalogue />
        <ControlsCatalogue />
        <SectionHeader title="Rows" />
        <Rows toggled={props.toggled} onToggle={props.onToggle} />
        <SectionHeader title="Concentric corners" />
        <PhotoBubble />
        <SectionHeader title="Icons" />
        <IconGrid />
      </ScrollView>
      <BottomAction
        primary={{ label: "Continue", onPress: NOTHING }}
        secondary={{ label: "Skip", onPress: NOTHING }}
      />
    </View>
  );
}
