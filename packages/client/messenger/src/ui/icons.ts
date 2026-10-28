import type { AndroidSymbol, SFSymbol } from "expo-symbols";

/** A symbol on each platform: an SF Symbol on iOS, a Material Symbol on Android. */
type Glyph = { readonly ios: SFSymbol; readonly android: AndroidSymbol };

/**
 * Every icon the app draws, by what it means: the SF Symbol and the Material
 * Symbol that stand for it (ui.md section 1.8, C132). A screen asks for a name
 * (`icon="memory"`), never for a symbol, so a glyph can change in one place.
 * This table is the only list of them: add a row here before using a new glyph.
 *
 * Both names are typed with the symbol sets themselves, so a name that is not
 * in the pinned SF Symbols or Material Symbols is a type error. Native
 * components read the same entry: `ICONS.search.ios` is a SwiftUI
 * `systemImage` and a `Stack.Toolbar` symbol, and `ICONS.search.android` is
 * the Material Symbol for Compose.
 */
export const ICONS = {
  back: { ios: "chevron.backward", android: "arrow_back" },
  forward: { ios: "chevron.forward", android: "chevron_right" },
  up: { ios: "chevron.up", android: "expand_less" },
  down: { ios: "chevron.down", android: "expand_more" },
  close: { ios: "xmark", android: "close" },
  clear: { ios: "xmark.circle.fill", android: "cancel" },
  // Remove this entry (an added address, a removable pill, a picked chat): one mark per platform (AD0-101), the
  // grey filled circle-x of the system's own clear buttons on iOS, the x of Material's input chip on Android.
  remove: { ios: "xmark.circle.fill", android: "close" },
  search: { ios: "magnifyingglass", android: "search" },
  add: { ios: "plus", android: "add" },
  compose: { ios: "square.and.pencil", android: "edit_square" },
  newGroup: { ios: "rectangle.stack.badge.plus", android: "library_add" },
  // More actions: the overflow of each platform, everywhere (AD0-8).
  more: { ios: "ellipsis", android: "more_vert" },
  sort: { ios: "arrow.up.arrow.down", android: "sort" },
  check: { ios: "checkmark", android: "check" },
  checkCircle: { ios: "checkmark.circle.fill", android: "check_circle" },
  // A status that is done and well (a Space's sync "Up to date"): never the filled check-circle, which only a selection draws (T15).
  synced: { ios: "checkmark.icloud", android: "cloud_done" },
  checkboxOn: { ios: "checkmark.square.fill", android: "check_box" },
  checkboxOff: { ios: "square", android: "check_box_outline_blank" },
  radioOn: { ios: "largecircle.fill.circle", android: "radio_button_checked" },
  radioOff: { ios: "circle", android: "radio_button_unchecked" },
  clock: { ios: "clock", android: "schedule" },
  // The outline circle on both platforms, like every other row glyph: a solid disc carries far more ink than its siblings (UL-73-DEVICES-3).
  warning: { ios: "exclamationmark.circle", android: "error" },
  // A bare "!" for a glyph that already sits in a shape (a failed empty state's hero, AD0-35).
  alert: { ios: "exclamationmark", android: "priority_high" },
  info: { ios: "info.circle", android: "info" },
  // The outline lock, like every other row glyph (AD1-28).
  lock: { ios: "lock", android: "lock" },
  offline: { ios: "wifi.slash", android: "wifi_off" },
  // Memories, and Remember this (C137): the cloud the owner chose, the "cloud/thinking-looking icon"; never a
  // sparkle, which the owner removed as decoration (AD0-33).
  memory: { ios: "cloud", android: "cloud" },
  // The message's memories as a list to open, beside Remember this in the selection bar: a stack of them, so no two actions share the cloud (C145).
  memories: { ios: "square.stack", android: "stacks" },
  // Refine the draft (the reply sheet's Ask field): one meaning, each platform's own pencil: iOS's pencil on a line,
  // Material's edit (not a list with a pencil, OWN-3, T2); no sparkle (AD0-33).
  wand: { ios: "pencil.line", android: "edit" },
  send: { ios: "arrow.up", android: "send" },
  // Fill the suggestion into the composer (R3-27): the corner arrow both systems show beside a search
  // suggestion, turned toward the field below; not the download arrow (AD0-26).
  insert: { ios: "arrow.down.left", android: "south_west" },
  replacedBy: {
    ios: "arrow.turn.down.right",
    android: "subdirectory_arrow_right",
  },
  reply: { ios: "arrowshape.turn.up.left", android: "reply" },
  forwardMessage: { ios: "arrowshape.turn.up.right", android: "forward" },
  copy: { ios: "doc.on.doc", android: "content_copy" },
  selectText: { ios: "text.cursor", android: "text_select_start" },
  share: { ios: "square.and.arrow.up", android: "share" },
  trash: { ios: "trash", android: "delete" },
  /** A message that was deleted: the platforms' "no longer here" mark, beside its notice. */
  removed: { ios: "nosign", android: "block" },
  photo: { ios: "photo", android: "image" },
  photos: { ios: "photo.on.rectangle", android: "photo_library" },
  document: { ios: "doc.text", android: "description" },
  // A voice message: a waveform, not the document glyph (AD0-96).
  voice: { ios: "waveform", android: "graphic_eq" },
  location: { ios: "mappin", android: "location_on" },
  camera: { ios: "camera", android: "photo_camera" },
  star: { ios: "star", android: "star" },
  link: { ios: "link", android: "link" },
  mail: { ios: "envelope", android: "mail" },
  openInApp: { ios: "arrow.up.right.square", android: "open_in_new" },
  pictureInPicture: { ios: "pip", android: "picture_in_picture_alt" },
  mute: { ios: "bell.slash", android: "notifications_off" },
  bell: { ios: "bell", android: "notifications" },
  people: { ios: "person.2", android: "group" },
  chats: { ios: "bubble.left.and.bubble.right", android: "forum" },
  space: { ios: "rectangle.stack", android: "layers" },
  // Taking a chat out of its Space: the Space's stack with its mark taken away, so it is never the glyph of opening the Space (T15).
  spaceRemove: { ios: "rectangle.stack.badge.minus", android: "layers_clear" },
  person: { ios: "person", android: "person" },
  invite: { ios: "person.badge.plus", android: "person_add" },
  // Requests waiting for an answer (people asking to join): an inbox tray on both, never the invite glyph, which means adding (AD4-10).
  requests: { ios: "tray", android: "inbox" },
  phone: { ios: "iphone", android: "smartphone" },
  settings: { ios: "gearshape", android: "settings" },
  exit: { ios: "rectangle.portrait.and.arrow.right", android: "logout" },
  report: { ios: "flag", android: "flag" },
  timer: { ios: "timer", android: "timer" },
  gift: { ios: "gift", android: "redeem" },
  pause: { ios: "pause.circle", android: "pause_circle" },
  description: { ios: "text.alignleft", android: "notes" },
  // The glyphs a Space icon can show (the contract's `GROUP_ICON_GLYPHS`; `space` is above).
  home: { ios: "house", android: "home" },
  heart: { ios: "heart", android: "favorite" },
  work: { ios: "briefcase", android: "work" },
  school: { ios: "graduationcap", android: "school" },
  travel: { ios: "airplane", android: "flight" },
  trophy: { ios: "trophy", android: "emoji_events" },
  music: { ios: "headphones", android: "headphones" },
  games: { ios: "gamecontroller", android: "sports_esports" },
  food: { ios: "fork.knife", android: "restaurant" },
  pets: { ios: "pawprint", android: "pets" },
  // The glyph inside a network badge: a generic mark, never the real logo.
  whatsapp: { ios: "bubble.left.fill", android: "chat_bubble" },
  instagram: { ios: "camera.fill", android: "photo_camera" },
  messenger: { ios: "bolt.fill", android: "bolt" },
} as const satisfies Record<string, Glyph>;

export type IconName = keyof typeof ICONS;

/**
 * iOS: how much larger an SF Symbol is drawn than the square it is asked for,
 * so symbols of different widths match optically (AD4-5). `SymbolView` fits
 * each symbol's picture into the square by its longer side, so a wide symbol
 * draws small: at the same weight `person.2` (28 wide, 21 high) came out about
 * 60 % of `person`'s height (19 by 19) and `briefcase` (25 by 21) about 85 %,
 * three plan glyphs in three sizes. These factors make the ink as high as
 * `person`'s, measured from the symbols' pictures at the plan glyph's weight
 * (heavy): 17.0 pt of ink for `person`, 17.5 for `person.2`, 19 for `briefcase`.
 * A symbol not listed is drawn at the size of its square. Only a glyph that is
 * `matched` takes it (the plan cards' glyphs): fitted everywhere, these two
 * outsized every unfitted neighbour in the Space's rows, the icon picker and
 * the benefit tiles (AD5-2), so no other symbol is drawn so.
 */
const OPTICAL_FIT: Readonly<Partial<Record<IconName, number>>> = {
  people: 1.43,
  work: 1.18,
};

/** How much larger an SF Symbol is drawn than its square, 1 for one that matches the others as it is (`OPTICAL_FIT`). */
export function opticalFit(name: IconName): number {
  return OPTICAL_FIT[name] ?? 1;
}

/**
 * iOS: the hero glyph's own fit, for the symbols that read light in the hero's
 * disc beside the gift and the stack at their natural size (main-r5-merge-1):
 * `person.2` is wide and low, its ink about 24 px high against the gift's 30,
 * so a hero draws it about one point taller. A fraction of `OPTICAL_FIT`, which
 * matches the plan trio's ink exactly where they stand side by side; in a disc
 * of its own the glyph only needs to read as large as its neighbours' discs.
 */
const HERO_FIT: Readonly<Partial<Record<IconName, number>>> = {
  people: 1.07,
};

/** How much larger a hero's SF Symbol is drawn than its square, 1 for one that reads as large as the others as it is (`HERO_FIT`). */
export function heroFit(name: IconName): number {
  return HERO_FIT[name] ?? 1;
}
