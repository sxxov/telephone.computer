import {
  ACCENT,
  ANDROID_TONES,
  BUBBLE_MINE,
  IOS_HIGH_CONTRAST,
  INVERSE,
  IOS_TONES,
  MEDIA_SCRIM,
  MONOGRAM,
  NETWORK,
  ON_ACCENT,
  ON_ACCENT_SECONDARY,
  ON_BUBBLE_MINE,
  ON_DESTRUCTIVE_IOS,
  ON_MEDIA,
  PRESSED_ON_ACCENT,
  SCRIM,
  SCRIM_SAMPLE,
  SKELETON,
  STATUS,
  type Tone,
} from "./reference";
import { both, dynamic, each, system, type Pair, type TokenSpec } from "./spec";

/**
 * The semantic colour roles (ui-library.md §5.5): one name, resolved per
 * platform and appearance. Components name a role; the values are the
 * reference palette's (`reference.ts`). On iOS every grey the app picks is a
 * pure grey drawn with `DynamicColorIOS`, never the system's tinted greys
 * (§0 R-2); system bars, menus, alerts and the keyboard keep their own.
 */

/** A tone of the reference palette, on both platforms. */
function tone(name: Tone): TokenSpec {
  return each(
    dynamic(IOS_TONES[name], IOS_HIGH_CONTRAST[name]),
    ANDROID_TONES[name],
  );
}

/** A colour that carries meaning: its own iOS pair, with Increase Contrast, and Android's. */
function status(name: keyof typeof STATUS): TokenSpec {
  const spec: r<{ ios: Pair; iosHigh?: Pair; android: Pair }> = STATUS[name];
  return each(dynamic(spec.ios, spec.iosHigh), spec.android);
}

export const COLOR_ROLES = {
  /**
   * The surface ladder, relative to its container (§0 R-1). `screen` is a
   * page and what sits on it; `modal` is a sheet, a dialog or a menu and what
   * sits on it: the page tone in light, a step up in dark, as iOS's elevated
   * colours are. `raised` (groups, cards, bubbles) is lighter than `base` in
   * both appearances; `inset` (fields, quiet fills) is set apart from both.
   * `plain` is the iOS chat list's white or black page, with nothing raised on
   * it; Android has no plain page, so it is the page there.
   */
  surface: {
    plain: tone("plain"),
    /**
     * The fill of a quiet control on an inset surface (AD2-1): a callout on the
     * plain page, a chip group, whose container is the inset grey itself, would
     * leave the control's capsule the same grey as what holds it.
     */
    onInset: tone("onFill"),
    screen: {
      base: tone("page"),
      raised: tone("raised"),
      inset: tone("fill"),
    },
    modal: {
      base: tone("sheet"),
      raised: tone("sheetRaised"),
      inset: tone("sheetFill"),
    },
    /**
     * A dialog, a container that floats over a page and its cards (R2-2, T14): the top of the ladder, white in light and the
     * conversation's reply step in dark, in both looks and on both platforms, so it is never darker than what it covers.
     */
    floating: tone("floating"),
    /**
     * The conversation's ladder (OWN-4, T14): the lightest step is the most
     * raised, in light and in dark, the same on both platforms. `canvas` is the
     * timeline's page, `bubble` an incoming message and the inline group's
     * surface (and the reply sheet's panel), `reply` a reply: a suggestion, the
     * quote of a message already replied to, the sheet's option rows. A reply
     * never takes `screen.inset`, whose direction flips between the looks.
     */
    conversation: {
      canvas: tone("canvas"),
      bubble: tone("bubble"),
      reply: tone("reply"),
      /** A quiet fill on the canvas (the message field, a letter avatar, the reply strip): 4.5 L* below it in light. */
      quiet: tone("quiet"),
    },
    /**
     * A top app bar while content is under it (OWN-8): one step lighter than the
     * page it sits on, in both looks. `screen` is a screen's page, `modal` a
     * sheet's, `conversation` the timeline's canvas (the bubble step).
     */
    bar: {
      screen: tone("barRaised"),
      modal: tone("barRaisedSheet"),
      conversation: tone("barConversation"),
    },
  },
  /** Text and glyphs. `tertiary` is decoration only (chevrons), never meaning. */
  text: {
    primary: each(
      system("label", IOS_TONES.label.light, IOS_TONES.label.dark),
      ANDROID_TONES.label,
    ),
    secondary: tone("secondaryLabel"),
    tertiary: tone("tertiaryLabel"),
    disabled: tone("disabledLabel"),
    onAccent: both(ON_ACCENT),
    /** On the person's own message bubble (`accent.mine`): light in both appearances. */
    onMine: both(ON_BUBBLE_MINE),
    /** A quieter line on the accent fill: the count in the chosen pill. */
    onAccentSecondary: both(ON_ACCENT_SECONDARY),
    /** On a fill that is the same in light and dark: a network badge, the time on a photo. */
    onMedia: both(ON_MEDIA),
    /**
     * On the filled destructive control: white on iOS in both appearances, as
     * every iOS filled red carries (AD4-7), and on Android the accent's ink
     * (white in light, near-black in dark), M3's onError pairing (AD3-4).
     */
    onDestructive: each(dynamic(ON_DESTRUCTIVE_IOS), ON_ACCENT),
  },
  /**
   * The colour the app picks where it needs one (C135): primary buttons,
   * selected pills, unread badges, outgoing bubbles, selection marks, links.
   */
  accent: {
    fill: both(ACCENT),
    /** The person's own message bubble (C144): the accent in light, a mid-dark grey step in dark, under `text.onMine`. */
    mine: both(BUBBLE_MINE),
  },
  status: {
    /** Destructive text and glyphs the app draws: one red per appearance (AD0-4). */
    destructive: status("destructive"),
    /**
     * The fill of a filled destructive control. In light, the destructive red
     * of words and glyphs on both platforms (AD3-4): one deep red for a button
     * and for a Revoke or a Sign out beside it, as M3's error colour does on
     * Android. In dark on iOS, the same hue deeper, under a white label
     * (AD4-7); Android keeps M3's light error colour under its dark ink.
     */
    destructiveFill: status("destructiveFill"),
    destructiveWash: status("destructiveWash"),
    failure: status("failure"),
    offline: status("offline"),
  },
  /**
   * The inverse surface of a transient notice (OWN-1, T17): Android's snackbar, apart from the primary fill. The
   * container, the words on it and its action (M3's inverseSurface, inverseOnSurface, inversePrimary).
   */
  inverse: {
    surface: both(INVERSE.surface),
    onSurface: both(INVERSE.onSurface),
    action: both(INVERSE.action),
  },
  /** What stands for content that is still arriving (OWN-6): the ink of a placeholder (the shimmer's band is `theme.skeleton`). */
  skeleton: {
    ink: each(dynamic(SKELETON.ink.ios), SKELETON.ink.android),
  },
  line: {
    /** Inset hairlines inside a list and dividers: decoration only. */
    separator: tone("separator"),
  },
  /** State layers: pressed, chosen and disabled, one look each. */
  state: {
    pressed: tone("pressed"),
    pressedOnAccent: each(
      dynamic(PRESSED_ON_ACCENT.ios),
      PRESSED_ON_ACCENT.android,
    ),
    /** A chosen item on a surface: a menu's picked item, an icon container. */
    selected: tone("selected"),
    disabledFill: tone("disabledFill"),
  },
  scrim: {
    /** Behind a modal sheet or dialog (§0 R-9): the only elevation the app draws. */
    modal: both(SCRIM),
    /** The pill behind the time on a photo. */
    media: both(MEDIA_SCRIM),
    /** The dim of a catalogue sample of an overlay: lighter than the modal scrim, which the sample's box would show as a slab (AD4-9). */
    sample: both(SCRIM_SAMPLE),
  },
  /** Colours the content owns. */
  content: {
    photoPlaceholder: tone("placeholder"),
    avatarFill: both(MONOGRAM.fill),
    /** The plate of an avatar with no photo, a step lighter than the surface it is drawn on (`plateFill`). */
    plate: {
      page: tone("platePage"),
      card: tone("plateCard"),
      inset: tone("plateInset"),
    },
    avatarInitials: both(MONOGRAM.initials),
    networkWhatsapp: both(NETWORK.whatsapp),
    networkInstagram: both(NETWORK.instagram),
    networkMessenger: both(NETWORK.messenger),
  },
} as const;
