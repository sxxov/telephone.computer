import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { Badge } from "../../../ui/components/Badge";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import { IconTile } from "../../../ui/components/IconTile";
import { Sparkle } from "../../../ui/components/Sparkle";
import { Text } from "../../../ui/components/Text";
import { withAlpha } from "../../../ui/theme/color";
import { useTheme } from "../../../ui/theme/useTheme";
import { AppDisc, Bubble, BubbleText, Disc } from "./ArtParts";

// The first run's illustrations (ui.md 3.11): 350 by 280 boxes of simple
// shapes and Lucide glyphs. They are decoration, so FirstRunPage hides them
// from screen readers, and their sample names and messages are made up.

/** The welcome picture: a message from each app, and a reply with a memory. */
export function WelcomeArt() {
  return (
    <View style={{ width: 350, height: 280 }}>
      <Bubble place={{ left: 24, top: 10, width: 188 }}>
        <BubbleText text="Jom makan tonight?" />
      </Bubble>
      <AppDisc place={{ left: 0, top: 0 }} network="whatsapp" />
      <Bubble place={{ left: 112, top: 78, width: 224 }}>
        <BubbleText text="That café was so good!" />
      </Bubble>
      <AppDisc place={{ left: 306, top: 60 }} network="instagram" />
      <Bubble place={{ left: 32, top: 146, width: 184 }}>
        <BubbleText text="Charger tomorrow?" />
      </Bubble>
      <AppDisc place={{ left: 8, top: 170 }} network="facebook_messenger" />
      <Bubble place={{ left: 96, top: 216, width: 240 }} mine>
        <BubbleText text="Okay lah, see you at 8" mine />
      </Bubble>
      <Disc
        place={{ left: 302, top: 196 }}
        size={48}
        icon="memory"
        fill="tint"
      />
    </View>
  );
}

function ChatLine(
  props: r<{
    name: string;
    preview: string;
    network: SourceNetwork;
    unread?: number;
  }>,
) {
  const theme = useTheme();
  return (
    <View
      style={{
        height: 48,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.md,
        paddingHorizontal: theme.space.lg,
      }}
    >
      <Avatar
        name={props.name}
        size={36}
        network={props.network}
        ring="surfaceFloating"
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role="callout" strong numberOfLines={1}>
          {props.name}
        </Text>
        <Text role="caption" color="labelSecondary" numberOfLines={1}>
          {props.preview}
        </Text>
      </View>
      {props.unread !== undefined && <Badge count={props.unread} />}
    </View>
  );
}

/** "One Inbox": the three apps flowing into one list with Space tabs. */
export function InboxArt() {
  const theme = useTheme();
  return (
    <View style={{ width: 350, height: 280 }}>
      <AppDisc place={{ left: 30, top: 0 }} network="whatsapp" />
      <AppDisc place={{ left: 153, top: 0 }} network="instagram" />
      <AppDisc place={{ left: 276, top: 0 }} network="facebook_messenger" />
      <GlassSurface
        radius={22}
        layout={{
          position: "absolute",
          left: 10,
          top: 76,
          width: 330,
          height: 204,
        }}
      >
        <View
          style={{
            height: 44,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.xxxl,
            paddingHorizontal: theme.space.lg,
          }}
        >
          <Text role="title">All</Text>
          <Text role="title" color="labelSecondary">
            Family
          </Text>
        </View>
        <ChatLine
          name="Mum"
          preview="Jom makan tonight? Dad's buying satay"
          network="whatsapp"
          unread={2}
        />
        <ChatLine
          name="Priya Nair"
          preview="That café was so good, sending pics"
          network="instagram"
          unread={1}
        />
        <ChatLine
          name="Hafiz"
          preview="Can pass me the charger tomorrow?"
          network="facebook_messenger"
        />
      </GlassSurface>
    </View>
  );
}

/** "Memories That Help": a message, the memory drawn from it, and a reply that uses it. */
export function MemoryArt() {
  const theme = useTheme();
  return (
    <View style={{ width: 350, height: 280 }}>
      <Bubble place={{ left: 0, top: 0, width: 300 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text role="caption" strong>
            Wei Jie
          </Text>
          <Sparkle count={1} />
        </View>
        <Text role="callout" numberOfLines={1}>
          Can someone pick up Ah Ma at 11?
        </Text>
      </Bubble>
      <GlassSurface
        radius={theme.radius.card}
        layout={{ position: "absolute", left: 20, top: 82, width: 310 }}
      >
        <View style={{ padding: theme.space.md, gap: theme.space.sm }}>
          <View style={{ flexDirection: "row", gap: theme.space.md }}>
            <IconTile round icon="memory" size={24} />
            <View style={{ flex: 1 }}>
              <Text role="callout" strong>
                Ah Ma's check-up is every second Saturday
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: "row", paddingLeft: 36 }}>
            <Badge label="Yours" />
          </View>
        </View>
      </GlassSurface>
      <GlassSurface
        radius={theme.radius.inlineCard}
        layout={{ position: "absolute", left: 40, top: 196, width: 310 }}
      >
        <View style={{ padding: theme.space.sm, gap: theme.space.xs }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: theme.space.xs,
              paddingHorizontal: theme.space.sm,
            }}
          >
            <Icon name="memory" size={14} color="labelSecondary" />
            <Text role="caption" color="labelSecondary">
              Suggested
            </Text>
          </View>
          <View
            style={{
              borderRadius: theme.radius.inlineCardInner,
              backgroundColor: theme.colors.tintContainer,
              padding: theme.space.md,
            }}
          >
            <Text role="callout" color="onTintContainer">
              I can pick her up, I'll leave at 10:30
            </Text>
          </View>
        </View>
      </GlassSurface>
    </View>
  );
}

/** Avatars side by side, each tucked under the one before. */
function AvatarStack(props: r<{ names: readonly string[]; size: number }>) {
  return (
    <View style={{ flexDirection: "row" }}>
      {props.names.map((name: string, index: number) => (
        <View key={name} style={{ marginLeft: index === 0 ? 0 : -8 }}>
          <Avatar name={name} size={props.size} ring="surfaceFloating" />
        </View>
      ))}
    </View>
  );
}

/** A grey bubble shape: a message that stays on the phone. */
function MessageShape(props: r<{ width: number; mine?: boolean }>) {
  const theme = useTheme();
  const mine = props.mine === true;
  return (
    <View
      style={{
        width: props.width,
        height: mine ? 26 : 30,
        borderRadius: 14,
        backgroundColor: mine ? theme.colors.bubbleOut : theme.colors.bubbleIn,
        alignSelf: mine ? "flex-end" : "flex-start",
      }}
    />
  );
}

function PhoneCard() {
  const theme = useTheme();
  return (
    <GlassSurface
      radius={34}
      layout={{
        position: "absolute",
        left: 0,
        top: 0,
        width: 140,
        height: 280,
      }}
    >
      <View
        style={{
          flex: 1,
          margin: theme.space.sm,
          borderRadius: 26,
          backgroundColor: theme.colors.fill,
          padding: theme.space.md,
          paddingTop: theme.space.xxxl,
          gap: theme.space.sm,
          alignItems: "center",
        }}
      >
        <MessageShape width={76} />
        <MessageShape width={64} mine />
        <MessageShape width={88} />
        <Icon name="lock" size={28} color="tint" />
        <Text role="caption" strong center>
          Stays on this phone
        </Text>
      </View>
    </GlassSurface>
  );
}

/** "Private by Design": messages stay inside the phone; only a memory reaches a Space. */
export function PrivacyArt() {
  const theme = useTheme();
  return (
    <View style={{ width: 350, height: 280 }}>
      <PhoneCard />
      <View style={{ position: "absolute", left: 150, top: 118 }}>
        <Icon name="memory" size={24} color="tint" />
      </View>
      <GlassSurface
        radius={22}
        layout={{ position: "absolute", left: 210, top: 76, width: 140 }}
      >
        <View
          style={{
            padding: theme.space.md,
            alignItems: "center",
            gap: theme.space.xs,
          }}
        >
          <IconTile round icon="people" size={44} />
          <Text role="headline">Family</Text>
          <Text role="caption" color="labelSecondary" center>
            Memories you choose to share
          </Text>
          <AvatarStack names={["Mum", "Wei Jie", "Auntie Grace"]} size={28} />
        </View>
      </GlassSurface>
    </View>
  );
}

function MemoryLine(props: r<{ text: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        gap: theme.space.md,
        alignItems: "center",
      }}
    >
      <IconTile round icon="memory" size={24} />
      <View style={{ flex: 1 }}>
        <Text role="callout">{props.text}</Text>
      </View>
    </View>
  );
}

/** "First Space": a Space with its chats, members and the memories it would share. */
export function FirstSpaceArt() {
  const theme = useTheme();
  return (
    <View style={{ width: 350, height: 280 }}>
      <GlassSurface
        radius={22}
        layout={{
          position: "absolute",
          left: 10,
          top: 0,
          width: 330,
          height: 280,
        }}
      >
        <View style={{ padding: theme.space.lg, gap: theme.space.lg }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: theme.space.md,
            }}
          >
            <IconTile round icon="people" size={44} />
            <View style={{ flex: 1 }}>
              <Text role="headline">Family</Text>
              <Text role="caption" color="labelSecondary">
                3 chats · 4 members
              </Text>
            </View>
          </View>
          <AvatarStack
            names={["Mum", "Wei Jie", "Auntie Grace", "Aisha"]}
            size={36}
          />
          <View style={{ gap: theme.space.md }}>
            <MemoryLine text="Ah Ma's check-up is every second Saturday" />
            <MemoryLine text="Lunch moved to Auntie Grace's from November" />
          </View>
        </View>
      </GlassSurface>
    </View>
  );
}

/** "You're All Set": soft rings, a check, and the three apps. */
export function AllSetArt() {
  const theme = useTheme();
  const rings = [
    { left: 40, top: 5, size: 270, alpha: 0.05 },
    { left: 75, top: 40, size: 200, alpha: 0.07 },
    { left: 107, top: 72, size: 136, alpha: 0.09 },
  ];
  return (
    <View style={{ width: 350, height: 280 }}>
      {rings.map((ring: r<(typeof rings)[number]>) => (
        <View
          key={ring.size}
          style={{
            position: "absolute",
            left: ring.left,
            top: ring.top,
            width: ring.size,
            height: ring.size,
            borderRadius: ring.size / 2,
            backgroundColor: withAlpha(theme.colors.tint, ring.alpha),
          }}
        />
      ))}
      <Disc place={{ left: 127, top: 92 }} size={96} icon="check" fill="tint" />
      <AppDisc place={{ left: 70, top: 40 }} network="whatsapp" />
      <AppDisc place={{ left: 250, top: 70 }} network="instagram" />
      <AppDisc place={{ left: 150, top: 220 }} network="facebook_messenger" />
    </View>
  );
}
