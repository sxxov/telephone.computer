import { Stack as Router } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import {
  ScrollEdgeView,
  scrollEdgeAvailable,
} from "../../../../modules/scroll-edge";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useScrolledBarTone } from "../../screens/barTone";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { BarUnderContext, useBarUnderState } from "./barUnder";
import { PageFade } from "./parts/PageFade";
import { useSoftEdge } from "./softEdge";

const { float } = CONVERSATION;

/**
 * Everything that floats over the timeline and stays above the keyboard: the
 * composer and what is told above it. The layer is the size of the screen and
 * moves up with the keyboard, frame by frame, so what is placed in it from
 * the bottom is placed from the keyboard's top while it is up, with
 * `keyboardOffset` less than the keyboard's height between them. It takes no
 * touches itself.
 */
export function FloatingLayer(
  props: r<{ keyboardOffset: number; children: ReactNode }>,
) {
  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      offset={{ closed: 0, opened: props.keyboardOffset }}
      style={StyleSheet.absoluteFill}
    >
      {props.children}
    </KeyboardStickyView>
  );
}

export type ComposerDockProps = {
  /** The `nativeID` the iOS long-press menu finds the dock by, to keep its card above it (AD5-11). */
  id?: string;
  /** Distance from the bottom of the screen with the keyboard down: the home indicator's height or more. */
  bottom: number;
  /** The dock's height, the reply's strip or sheet included: the timeline pads its end by it. */
  onHeight: (height: number) => void;
  /**
   * The reply sheet is up: the whole page behind it takes the modal scrim (§0 R-9, R3-26), so the sheet and the composer stand
   * out by tone, with no shadow. It is one scrim from the screen's top to its bottom, the message the sheet answers included
   * (UL-71-BAND-1): no row has a scrim of its own, so no gap between rows, no room under the list and no ramp lies lit over it,
   * whatever the list's position while the hold places its message.
   */
  dimmed: boolean;
  /** The composer is drawn and takes no touch: what it needs (the phone's draft store) is still opening. */
  idle?: boolean;
  children: ReactNode;
};

/**
 * The floating bottom area (ui.md 3.2): the reply's strip or sheet, and the
 * composer under it, 12 from the screen's sides. Android: the composer's
 * pieces sit on the page colour, which runs to the screen's edges and bottom,
 * so the timeline scrolls behind an opaque area as under a bottom app bar
 * (M3); on iOS the composer's fields are opaque and the page's scroll edge
 * effect fades the timeline out under it.
 */
export function ComposerDock(props: r<ComposerDockProps>) {
  const theme = useTheme();
  const window = useWindowDimensions();
  // iOS: the dock's container reaches above the glass for the system's soft edge (OWN-2); that room is empty, so the dock's height leaves it out.
  const extent = useSoftEdge();
  const soft = extent > 0;
  // The composer floats on the page's 16 pt margins (OWN-2), as every other row of the screen.
  const side = theme.spacing[4];
  const behind = {
    position: "absolute",
    left: -side,
    right: -side,
    bottom: -props.bottom,
  } as const;
  return (
    <View
      // The long-press menu on iOS finds the dock by this name, to stay above it (AD5-11); with the soft edge's room above the glass, it is the glass's own box that carries it.
      {...(props.id === undefined || soft ? {} : { nativeID: props.id })}
      collapsable={false}
      pointerEvents={props.idle === true ? "none" : "box-none"}
      onLayout={(event) =>
        props.onHeight(event.nativeEvent.layout.height - extent)
      }
      style={{
        position: "absolute",
        left: side,
        right: side,
        bottom: props.bottom,
      }}
    >
      {theme.platform === "android" && (
        <View
          pointerEvents="none"
          style={[
            behind,
            {
              top: -float.backdropAbove,
              backgroundColor: theme.color.surface.conversation.canvas,
            },
          ]}
        />
      )}
      {soft && (
        // The page's tone, whole, from the glass's top edge to the screen's bottom (OWN-2). With the reply sheet up, the scrim starts above
        // the sheet, so the ramp that would fade the timeline into the glass is left out: the page above the sheet is one even dim.
        <View pointerEvents="none" style={[behind, { top: 0 }]}>
          <PageFade edge={extent} still={props.dimmed} />
        </View>
      )}
      {props.dimmed && (
        <View
          pointerEvents="none"
          style={[
            behind,
            {
              // The one dim of the page: from the screen's top (the dock is drawn from its bottom, so a screen's height above its top reaches it) to
              // the screen's bottom, whole rows, the gaps between them, the message the sheet answers and the room under the list alike.
              top: -window.height,
              backgroundColor: theme.color.scrim.modal,
            },
          ]}
        />
      )}
      {soft ? (
        // The timeline fades out under the composer, as under the system's own bars, so no message reads through or beside it (AD1-26).
        // The container reaches above the glass, so the soft edge does too (OWN-2): the whole composer layer, the strip included.
        <ScrollEdgeView style={{ paddingTop: extent }}>
          <View
            collapsable={false}
            pointerEvents="box-none"
            {...(props.id === undefined ? {} : { nativeID: props.id })}
          >
            {props.children}
          </View>
        </ScrollEdgeView>
      ) : (
        props.children
      )}
    </View>
  );
}

/**
 * iOS: the bar over a conversation is transparent with the system's soft
 * scroll edge effect (AD0-51). The `automatic` style drew a lighter band with
 * a hard edge and a divider under the bar, which read as a white title bar
 * over the page (`d3063726`); `soft` fades what scrolls under the bar into
 * the page's own tone and draws nothing where nothing does.
 */
const CONVERSATION_BAR = {
  headerTransparent: true,
  scrollEdgeEffects: { top: "soft" },
} as const;

/**
 * A conversation's page: the screen's base tone, the bar's soft edge on iOS,
 * the bar's scrolled tone on Android (the timeline tells the frame when
 * messages run under the bar, and what sits in the bar follows through
 * `useBarUnder`), and the root the timeline's swipe to reply and the reply
 * sheet's drag need (gesture-handler gestures).
 */
export function ConversationFrame(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  const android = theme.platform === "android";
  const bar = useBarUnderState(android);
  const scrolled = useScrolledBarTone();
  const page = theme.color.surface.conversation.canvas;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: page }}>
      {theme.platform === "ios" ? (
        <Router.Screen options={CONVERSATION_BAR} />
      ) : (
        // The page colour is a theme role; the navigator only reads it.
        <Router.Screen
          options={{
            headerStyle: {
              backgroundColor: (bar.under ? scrolled : page) as string,
            },
          }}
        />
      )}
      {theme.platform === "ios" && scrollEdgeAvailable() ? (
        // The screen option reaches only a scroll view that is the first descendant; the timeline's is not, so the page marks its own.
        <ScrollEdgeView
          edge="top"
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: StyleSheet.hairlineWidth,
          }}
        />
      ) : null}
      <BarUnderContext value={bar}>{props.children}</BarUnderContext>
    </GestureHandlerRootView>
  );
}
