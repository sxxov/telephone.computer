import type { SourceNetwork } from "@common/contracts/source";
import type { IconName } from "../icons";
import type { ActionTone } from "../primitives/vocabulary";
import type { TileTone } from "../identity/IconTile";

/**
 * The typed core both row renderers share (ui-library.md §7.3): `Row`, the
 * virtualised one, and `FormRow`, the native one. Every slot is a named kind;
 * there is no `custom` slot, so a new kind is added here by name.
 */

/** What leads a row. */
export type RowLeading =
  | {
      kind: "avatar";
      name: string;
      /** The photo's file; the monogram until it is there. */
      photo?: string;
      /** The network the person or chat is on, at the avatar's corner. */
      badge?: SourceNetwork;
      /** A group chat's avatar: the group's shape on Android (ui.md 1.10). */
      group?: boolean;
      /** The photo could not be drawn: its owner may read the file again. */
      onPhotoError?: () => void;
      /** It has a photo whose file is being read: no initials until it arrives. */
      photoPending?: boolean;
    }
  /** A symbol in the row's fixed leading column. */
  | { kind: "icon"; icon: IconName }
  /**
   * A symbol on a tile. The tone says what the row does, and is the same
   * rule on both platforms (AD2-2): `neutral` (the default) for every row that
   * informs or navigates, the quiet grey tile, bare on iOS; `accent` only for
   * a row that adds something (Invite people, Link a chat app, New Space),
   * the one filled mark in its group, so the action reads before the
   * information; `destructive` for a row that loses something. A row never
   * takes `accent` to look important: a page of accent tiles ranks its
   * information above its actions.
   */
  | { kind: "tile"; icon: IconName; tone?: TileTone }
  /** A network's own logo: a source to link or a chat app. */
  | { kind: "logo"; network: SourceNetwork }
  /** A Space's glyph on its colour, or its initial (`SpaceIcon`). */
  | {
      kind: "space";
      name: string;
      look: { icon: IconName; tone: number | null } | null;
    };

/**
 * A row that is chosen or not. The kit places and draws the mark by the
 * platform (§0 R-5): a radio for a single choice; a leading round check on
 * iOS and a checkbox on Android for a multiple one. A screen never places it.
 */
export type RowSelection = {
  kind: "single" | "multi";
  selected: boolean;
  /**
   * Which rows are chosen has not been read yet (C146): the mark is a disc of ink at the mark's own size, under its
   * own shimmer, and the row takes no press, instead of drawing every row unchosen and then changing.
   */
  pending?: boolean;
};

export type TrailingValue = {
  kind: "value";
  value: string;
  /** The row opens a page that the value sums up ("Memories 12 ›"): the chevron after the value. */
  chevron?: boolean;
};
/** The row opens a page. */
export type TrailingChevron = { kind: "chevron" };
type TrailingSwitch = {
  kind: "switch";
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
};
/** The row's own button, for a row that is not itself pressed: a device's Revoke. */
export type TrailingButton = {
  kind: "button";
  label: string;
  onPress: () => void;
  tone?: ActionTone;
  /** A glyph before the label (R3-04). */
  icon?: IconName;
  /** What a screen reader says when the label is not enough: "Revoke iPhone 17". */
  accessibilityLabel?: string;
  disabled?: boolean;
  busy?: boolean;
};
/** A count of new things. */
type TrailingBadge = { kind: "badge"; count: number };
/**
 * How far something has come, as a bar at the row's end (`FormRow` only):
 * a share from 0 to 1, or null while it cannot be told, which the native bar
 * animates. A screen reader hears the share in the row's words.
 */
export type TrailingProgress = { kind: "progress"; value: number | null };

/**
 * A value that has not arrived (`FormRow` only, C146): a bar at the value's own size, `chars` characters wide ("12",
 * "Linked"), under its own shimmer in the value's place, and the chevron after it when the row opens a page. The row
 * is as wide and tall as with the value, so nothing moves when it arrives.
 */
export type TrailingPending = {
  kind: "pending";
  chars: number;
  chevron?: boolean;
};

export type RowTrailing =
  | TrailingValue
  | TrailingChevron
  | TrailingSwitch
  | TrailingButton
  | TrailingBadge;

export type RowContent = {
  title: string;
  /**
   * Quieter words that end the title's line, a direct chat's own note ("~Ben" after the number): set in the
   * secondary tone, never bold. A native row also takes a "~name" at the end of its title as the note
   * (`titleParts`), so a person's name is set in two roles at one place (AD5-7).
   */
  titleNote?: string;
  /** A second line under the title, in the secondary tone. */
  subtitle?: string;
  leading?: RowLeading;
  selection?: RowSelection;
  trailing?: RowTrailing;
  /**
   * `destructive` draws the title red: the row's action loses something. A
   * row's tones are these two for its title, and its tile's three
   * (`RowLeading` `tile`): the title is red for a loss only, and the accent
   * tile marks only a row that adds.
   */
  tone?: "default" | "destructive";
};
