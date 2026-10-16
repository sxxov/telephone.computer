import { type } from "arktype";

/**
 * The glyphs a Space icon can show, as semantic keys: the app maps each key to
 * one of its Lucide icons (C128), so the server stores a key and never a
 * picture. A small fixed set; an uploaded image is not a Space icon.
 */
export const GROUP_ICON_GLYPHS = [
  "space",
  "home",
  "heart",
  "work",
  "school",
  "star",
  "travel",
  "trophy",
  "music",
  "games",
  "food",
  "pets",
] as const;

/** The colours a Space icon can have, as keys the app maps to its tints. */
export const GROUP_ICON_COLORS = [
  "blue",
  "orange",
  "green",
  "purple",
  "red",
  "teal",
] as const;

/** A Space icon: one preset glyph on one preset colour. Requests are strict. */
export const GroupIcon = type({
  "+": "reject",
  glyph: type.enumerated(...GROUP_ICON_GLYPHS),
  color: type.enumerated(...GROUP_ICON_COLORS),
});
export type GroupIcon = typeof GroupIcon.infer;

// A key in a response is open: a newer server may add glyphs and colours, and an installed app
// that does not know one draws its default instead of failing the whole read (AP-11).
const IconKey = type("string").matching(/^[a-z][a-z0-9_]{0,31}$/);

/** A Space icon as a response carries it: the keys the server stored. */
export const GroupIconRead = type({
  "+": "reject",
  glyph: IconKey,
  color: IconKey,
});
export type GroupIconRead = typeof GroupIconRead.infer;

/** `PUT /v2/groups/{groupId}/icon`, the owner only: an icon, or `null` to take it away. */
export const SetGroupIcon = type({
  "+": "reject",
  icon: GroupIcon.or("null"),
});
export type SetGroupIcon = typeof SetGroupIcon.infer;

export const SetGroupIconResult = type({
  "+": "reject",
  kind: "'changed' | 'existing'",
})
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'not_authorized'" });
export type SetGroupIconResult = typeof SetGroupIconResult.infer;
