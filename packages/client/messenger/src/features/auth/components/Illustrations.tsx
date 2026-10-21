import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { useTheme } from "../../../ui/theme/useTheme";
import { BrandLogo } from "../../../ui/components/BrandLogo";
import { Art } from "../../../ui";

const {
  AppLogo,
  ArtFrame,
  Bar,
  Bubble,
  Column,
  Disc,
  InlineDisc,
  Panel,
  Rings,
  Row,
  useArtScale,
} = Art;

// The first run's illustrations (ui.md 3.11): simple shapes, symbols and the
// linked apps' own logos (C137) in a 350 by 280 design, scaled to the phone's
// width (the kit's illustration parts, `Art`). They hold no text: the page's words sit outside the
// picture and follow the text size. They are decoration, hidden from screen
// readers (FirstRunIntro).

/** A person's avatar in a chat line: the neutral monogram grey (C135), with the app's logo on its corner as the chat list badges a chat. */
function ChatAvatar(props: r<{ network: SourceNetwork }>) {
  const scale = useArtScale();
  const size = 36 * scale;
  const badge = 16 * scale;
  return (
    <View style={{ width: size, height: size }}>
      <InlineDisc size={36} fill="avatar" />
      <BrandLogo
        network={props.network}
        size={badge}
        layout={{ position: "absolute", right: -2 * scale, bottom: -2 * scale }}
      />
    </View>
  );
}

/** A chat in the list: the person's avatar with the app's badge, a name and a preview as bars, and an unread dot. */
function ChatLine(props: r<{ network: SourceNetwork; unread?: boolean }>) {
  return (
    <Row gap={12} center>
      <ChatAvatar network={props.network} />
      <Column gap={6}>
        <Bar width={90} strong tone="mutedForeground" />
        <Bar width={170} />
      </Column>
      {props.unread === true && <InlineDisc size={10} fill="tint" />}
    </Row>
  );
}

/** "One Inbox": the three apps' own logos (C137) over one list with Space tabs. */
export function InboxArt() {
  return (
    <ArtFrame>
      <AppLogo place={{ left: 30, top: 0 }} network="whatsapp" />
      <AppLogo place={{ left: 153, top: 0 }} network="instagram" />
      <AppLogo place={{ left: 276, top: 0 }} network="facebook_messenger" />
      <Panel
        place={{ left: 10, top: 76, width: 330, height: 204 }}
        radius={22}
        gap={16}
      >
        <Row gap={24}>
          <Bar width={34} strong tone="foreground" />
          <Bar width={54} strong />
        </Row>
        <ChatLine network="whatsapp" unread />
        <ChatLine network="instagram" unread />
        <ChatLine network="facebook_messenger" />
      </Panel>
    </ArtFrame>
  );
}

/**
 * "Memories That Help": a message, the memory drawn from it, and a reply that
 * uses it. On iOS the reply is the person's own message in the app's own
 * palette, an outgoing bubble's (C135): near-black with light lines in light
 * mode, near-white with dark lines in dark mode (DR-15, `a866f79d`).
 */
export function MemoryArt() {
  const ios = useTheme().platform === "ios";
  return (
    <ArtFrame>
      <Bubble place={{ left: 0, top: 0, width: 300 }} lines={[90, 200]} />
      <Disc place={{ left: 266, top: 6 }} size={28} icon="memory" fill="tint" />
      <Panel
        place={{ left: 20, top: 82, width: 310 }}
        radius={18}
        padding={12}
        gap={10}
      >
        <Row gap={12} center>
          <InlineDisc size={24} icon="memory" fill="tint" />
          <Column gap={6}>
            <Bar width={200} strong tone="mutedForeground" />
            <Bar width={120} />
          </Column>
        </Row>
        <Column indent={36}>
          <Bar width={44} strong tone="accent" />
        </Column>
      </Panel>
      <Panel
        place={{ left: 40, top: 196, width: 310 }}
        radius={16}
        padding={10}
        gap={8}
      >
        <Column indent={6}>
          <Bar width={60} />
        </Column>
        {/* The reply is the person's own bubble, in its canonical colours: light on dark in light mode, the
            other way round in dark (a866f79d). */}
        <Panel fill="bubbleOut" radius={12} padding={12} gap={8}>
          <Bar width={210} tone="bubbleOutForeground" />
          <Bar width={140} tone="bubbleOutForeground" />
        </Panel>
      </Panel>
    </ArtFrame>
  );
}

/** Discs side by side, each tucked under the one before and told apart by a ring of the card colour under it (never a border); they are neutral, as avatars are. */
function AvatarStack(props: r<{ count: number; size: number }>) {
  const theme = useTheme();
  const scale = useArtScale();
  const size = props.size * scale;
  const inner = size - 4 * scale;
  return (
    <View style={{ flexDirection: "row" }}>
      {Array.from({ length: props.count }, (_, index: number) => (
        <View
          key={index}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            marginLeft: index === 0 ? 0 : -8 * scale,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.tokens.card,
          }}
        >
          <View
            style={{
              width: inner,
              height: inner,
              borderRadius: inner / 2,
              backgroundColor: theme.avatar.background,
            }}
          />
        </View>
      ))}
    </View>
  );
}

/** A message that stays on the phone, as a bubble shape. */
function MessageShape(props: r<{ width: number; mine?: boolean }>) {
  const theme = useTheme();
  const scale = useArtScale();
  const mine = props.mine === true;
  return (
    <View
      style={{
        width: props.width * scale,
        height: (mine ? 26 : 30) * scale,
        borderRadius: 14 * scale,
        backgroundColor: mine ? theme.tokens.bubbleOut : theme.tokens.bubbleIn,
        alignSelf: mine ? "flex-end" : "flex-start",
      }}
    />
  );
}

function PhoneCard() {
  const theme = useTheme();
  const scale = useArtScale();
  return (
    <Panel
      place={{ left: 0, top: 0, width: 140, height: 280 }}
      radius={34 * scale}
      padding={8}
    >
      <View
        style={{
          flex: 1,
          borderRadius: 26 * scale,
          backgroundColor: theme.tokens.muted,
          padding: theme.space.md * scale,
          paddingTop: theme.space.xxxl * scale,
          gap: theme.space.sm * scale,
          alignItems: "center",
        }}
      >
        <MessageShape width={76} />
        <MessageShape width={64} mine />
        <MessageShape width={88} />
        <Icon name="lock" size={Math.round(28 * scale)} color="primary" />
      </View>
    </Panel>
  );
}

/** "Private by Design": chat history stays on the phone; what reaches a Space is a memory made from chats the person chose. */
export function PrivacyArt() {
  return (
    <ArtFrame>
      <PhoneCard />
      <Disc
        place={{ left: 150, top: 112 }}
        size={36}
        icon="memory"
        fill="tint"
      />
      <Panel
        place={{ left: 210, top: 76, width: 140 }}
        radius={22}
        padding={12}
        gap={8}
      >
        <Column gap={8} center>
          <InlineDisc size={44} icon="people" fill="tint" />
          <Bar width={64} strong tone="foreground" />
          <Bar width={96} />
          <AvatarStack count={3} size={28} />
        </Column>
      </Panel>
    </ArtFrame>
  );
}

/** A memory the Space would share: its mark and the bar of its words. */
function MemoryLine(props: r<{ width: number }>) {
  return (
    <Row gap={12} center>
      <InlineDisc size={24} icon="memory" fill="tint" />
      <Bar width={props.width} />
    </Row>
  );
}

/** "First Space": a Space with its chats, members and the memories it would share. */
export function FirstSpaceArt() {
  return (
    <ArtFrame>
      <Panel
        place={{ left: 10, top: 0, width: 330, height: 280 }}
        radius={22}
        gap={20}
      >
        <Row gap={12} center>
          <InlineDisc size={44} icon="people" fill="tint" />
          <Column gap={8}>
            <Bar width={70} strong tone="foreground" />
            <Bar width={110} />
          </Column>
        </Row>
        <AvatarStack count={4} size={36} />
        <Column gap={14}>
          <MemoryLine width={210} />
          <MemoryLine width={190} />
        </Column>
      </Panel>
    </ArtFrame>
  );
}

/** "You're All Set": soft rings, a check, and the three apps. */
export function AllSetArt() {
  return (
    <ArtFrame>
      <Rings fill="tint" />
      <Disc
        place={{ left: 127, top: 92 }}
        size={96}
        icon="check"
        fill="tint"
        hero
      />
      <AppLogo place={{ left: 70, top: 40 }} network="whatsapp" />
      <AppLogo place={{ left: 250, top: 70 }} network="instagram" />
      <AppLogo place={{ left: 150, top: 220 }} network="facebook_messenger" />
    </ArtFrame>
  );
}

/** "Get a Nudge": soft rings round a bell, and nothing else. The system draws the real notification, so there is no imitation of one. */
export function NotificationArt() {
  return (
    <ArtFrame>
      <Rings fill="tint" />
      <Disc
        place={{ left: 127, top: 92 }}
        size={96}
        icon="bell"
        fill="tint"
        hero
      />
    </ArtFrame>
  );
}
