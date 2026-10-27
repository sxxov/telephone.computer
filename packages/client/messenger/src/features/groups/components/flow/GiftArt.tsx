import { Art } from "../../../../ui";

const { ArtFrame, Bubble, Disc, Rings } = Art;

// The import gift's picture (C134), drawn like the first run's (shapes and symbols on the neutral tokens, no
// words): messages flowing toward a gift, with a memory made from one.

/** Soft rings round a gift, two message bubbles arriving from the sides, and the marks of a memory and a check. */
export function GiftArt() {
  return (
    <ArtFrame>
      <Rings fill="tint" />
      <Bubble place={{ left: 0, top: 34, width: 130 }} lines={[70]} />
      <Bubble place={{ left: 222, top: 196, width: 128 }} lines={[64]} mine />
      <Disc
        place={{ left: 127, top: 92 }}
        size={96}
        icon="gift"
        fill="tint"
        hero
      />
      <Disc
        place={{ left: 232, top: 70 }}
        size={36}
        icon="memory"
        fill="tint"
      />
      <Disc place={{ left: 88, top: 204 }} size={30} icon="check" fill="tint" />
    </ArtFrame>
  );
}
