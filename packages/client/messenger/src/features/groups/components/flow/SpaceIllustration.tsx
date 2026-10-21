import { Art } from "../../../../ui";

const { AppLogo, ArtFrame, Bubble, Disc } = Art;

// What a Space is (ui.md 3.9, step 0), drawn from the kit's illustration parts
// in their 350 by 280 design, scaled to the phone's width: no words, and
// decoration only (FlowPage hides it from screen readers).

/**
 * Someone's message beside their avatar and the person's own reply,
 * overlapping; the memory sparkle the reply draws on, in the picture's hero
 * disc; and the three chat apps a Space's chats come from, by their own logos
 * (C137).
 */
export function SpaceIllustration() {
  return (
    <ArtFrame>
      <Disc place={{ left: 0, top: 58 }} size={36} fill="avatar" />
      <Bubble place={{ left: 46, top: 40, width: 190 }} lines={[110, 80]} />
      <Bubble
        place={{ left: 120, top: 128, width: 220 }}
        lines={[140, 96]}
        mine
      />
      <Disc
        place={{ left: 262, top: 0 }}
        size={80}
        icon="memory"
        fill="tint"
        hero
      />
      <AppLogo place={{ left: 0, top: 236 }} network="whatsapp" size={36} />
      <AppLogo place={{ left: 48, top: 236 }} network="instagram" size={36} />
      <AppLogo
        place={{ left: 96, top: 236 }}
        network="facebook_messenger"
        size={36}
      />
    </ArtFrame>
  );
}
