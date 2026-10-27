import {
  AppLogo,
  ArtFrame,
  Bar,
  Bubble,
  Column,
  Disc,
  InlineDisc,
  Orbit,
  Panel,
  Rings,
  Row,
  useArtScale,
} from "./art/parts";
import { Glyph, Message, People, Person, Screen } from "./art/people";

/**
 * The pieces an illustration is drawn from (ui-library.md §7.8, DC-28): its
 * frame scaled to the phone's width (`ArtFrame`, `useArtScale`), discs, app
 * logos (alone, or on a ring at even angles: `Orbit`), text bars, rows and
 * columns, panels, chat bubbles and soft rings,
 * people, bare messages, a phone's screen and a lone glyph, each at a place
 * in the 350 by 280 design. Pictures hold no words and are decoration. One
 * namespace, so the parts keep their names (`Art.Row` is not the list's
 * `Row`).
 */
export const Art = {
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
  useArtScale,
} as const;
