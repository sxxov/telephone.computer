import type { SourceNetwork } from "@common/contracts/source";
import { Art } from "../../../ui";

const {
  AppLogo,
  ArtFrame,
  Bar,
  Bubble,
  Column,
  Disc,
  Glyph,
  InlineDisc,
  Message,
  Orbit,
  Panel,
  People,
  Person,
  Rings,
  Row,
  Screen,
} = Art;

// The first run's illustrations (ui.md 3.11): simple shapes, symbols and the
// linked apps' own logos (C137) in a 350 by 280 design, scaled to the phone's
// width (the kit's illustration parts, `Art`). They hold no text: the page's words sit outside the
// picture and follow the text size. They are decoration, hidden from screen
// readers (FirstRunIntro).

/** A chat in the list: the person's avatar with the app's badge, a name and a preview as bars, and an unread dot. */
function ChatLine(props: r<{ network: SourceNetwork; unread?: boolean }>) {
  return (
    <Row gap={12} center>
      <Person size={36} network={props.network} />
      <Column gap={6}>
        <Bar width={90} strong tone="secondary" />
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
        place={{ left: 0, top: 76, width: 350, height: 204 }}
        radius={22}
        gap={16}
      >
        <Row gap={24}>
          <Bar width={34} strong tone="primary" />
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
            <Bar width={200} strong tone="secondary" />
            <Bar width={120} />
          </Column>
        </Row>
        <Column indent={36}>
          <Bar width={44} strong tone="inset" />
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
        <Panel fill="accent" radius={12} padding={12} gap={8}>
          <Bar width={210} tone="onAccent" />
          <Bar width={140} tone="onAccent" />
        </Panel>
      </Panel>
    </ArtFrame>
  );
}

/** The phone that keeps the chats: its screen with messages on it and a lock. */
function PhoneCard() {
  return (
    <Panel
      place={{ left: 0, top: 0, width: 140, height: 280 }}
      radius={34}
      padding={8}
    >
      <Screen>
        <Message width={76} />
        <Message width={64} mine />
        <Message width={88} />
        <Glyph icon="lock" size={28} />
      </Screen>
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
          <Bar width={64} strong tone="primary" />
          <Bar width={96} />
          <People count={3} size={28} />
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
      {/* The card spans the picture, as every block of a flow page spans the margins (AD0-100), and its content
          fills it evenly, so no third of it is left empty (AD0-89). */}
      <Panel
        place={{ left: 0, top: 0, width: 350, height: 280 }}
        radius={22}
        padding={30}
        gap={28}
      >
        <Row gap={12} center>
          <InlineDisc size={52} icon="people" fill="tint" />
          <Column gap={8}>
            <Bar width={70} strong tone="primary" />
            <Bar width={110} />
          </Column>
        </Row>
        <People count={4} size={44} />
        <Column gap={18}>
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
      <Orbit networks={["whatsapp", "instagram", "facebook_messenger"]} />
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
