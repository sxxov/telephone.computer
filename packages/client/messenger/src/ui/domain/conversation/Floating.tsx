import { Stack as Router } from "expo-router";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useEffect, type ReactNode } from "react";
import {
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { fadeMenuDim } from "../../../../modules/context-preview";
import {
  BarBlurView,
  ScrollEdgeView,
  scrollEdgeAvailable,
} from "../../../../modules/scroll-edge";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { scheduleOnRN } from "react-native-worklets";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useScrolledBarTone } from "../../screens/barTone";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { BarUnderContext, useBarUnderState } from "./barUnder";
import { FieldGrowthContext, type FieldGrowth } from "./fieldGrowth";
import { PageFade } from "./parts/PageFade";
import { BarFade } from "./parts/BarFade";
import { COLOR_ROLES } from "../../theme/colors";
import { COMPOSER } from "../../theme/composer";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { useReducedTransparency } from "../../hooks/useReducedTransparency";
import { MOTION_ROLES } from "../../theme/motion";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
  /**
   * The room the dock holds above its own content (the reply's strip or sheet, which stand in a slot out of the dock's flow): the
   * soft edge and the page's tone reach up by it, in the frame it is written, so they never lead or trail the strip (UL-71 S2).
   */
  room?: SharedValue<number>;
  /**
   * How much taller than one line the composer's field is now (`FieldGrowthContext`): the field grows upward out of the dock's own height,
   * so the page's tone and soft edge behind it, the slot above it and the notices follow it in the frame it is written, and the
   * timeline's end room does too (C150).
   */
  field?: FieldGrowth;
  /**
   * The reply's strip or sheet, the one reply indicator: it stands in a slot above the dock's own content and out of its flow, so the
   * dock's height is the row's and the notices' only, and what the slot holds takes the room the screen gives it (UL-71 S2). The slot
   * is a child of the dock's full-height layer, not of the composer: every ancestor of the strip spans it, so its accessibility
   * node, its touch area and its pixels are one rectangle (on Android a node's bounds are clipped to each ancestor's, and a strip
   * outside its parent had an empty node that TalkBack could not focus).
   */
  strip?: ReactNode;
  /** The slot's height with its gap above the row, from its layout: the room a sheet takes, which the screen's dock moves the list by. */
  onSlotLayout?: (height: number) => void;
  /** The reply sheet's Ask field is in use: the row gives way to it, so the slot has no gap above the row. */
  asking?: boolean;
  children: ReactNode;
};

/**
 * The conversation's bottom edge on iOS, the same treatment as the top's (`TopEdge`): a blur of the system's material masked by a gradient,
 * near-opaque only under the home indicator, dimmed under the composer's glass, fading to clear above it. The page's plain tone and
 * ramp (`PageFade`) stand under Reduce Transparency and while the reply sheet is up (the modal scrim); a build without the module draws no
 * dock edge at all (the dock's extent is 0).
 */
function DockEdge(props: r<{ edge: number; still: boolean }>) {
  const theme = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const reduced = useReducedTransparency();
  const { ramp, blurFade } = COMPOSER.ios;
  if (props.still || reduced)
    return <PageFade edge={props.edge} still={props.still} />;
  return (
    <BarBlurView
      from="bottom"
      solid={bottom}
      ramp={blurFade}
      tone={COLOR_ROLES.surface.conversation.canvas.ios[theme.scheme]}
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        top: props.edge - ramp,
      }}
    />
  );
}

/**
 * What the dock draws behind its own content, each as one function of the room the strip or sheet holds above it (the room is
 * one value, written in the frame the strip or sheet appears): Android's opaque page tone behind it, iOS's page tone from the glass's top
 * edge (the strip's, when it is up) to the screen's bottom (OWN-2), and iOS's soft scroll edge, so none leads or trails the strip
 * (UL-71 S2). With the reply sheet up (`still`), the scrim starts above the sheet, so the ramp that would fade the timeline into the
 * glass is left out: the page above the sheet is one even dim. The soft edge's container is a layer of its own behind the content,
 * so the dock's height never contains it; it reaches above the glass by the soft edge's room too (OWN-2), and the timeline fades
 * out under the composer as under the system's own bars, so no message reads through or beside it (AD1-26).
 */
function DockBehind(
  props: r<{
    room: SharedValue<number>;
    field: SharedValue<number>;
    extent: number;
    still: boolean;
    side: number;
    bottom: number;
  }>,
) {
  const theme = useTheme();
  const { room, field } = props;
  const reach = useAnimatedStyle(() => ({ top: 0 - room.get() - field.get() }));
  const reachAndroid = useAnimatedStyle(() => ({
    top: -float.backdropAbove - room.get() - field.get(),
  }));
  const behind = {
    position: "absolute",
    left: -props.side,
    right: -props.side,
    bottom: -props.bottom,
  } as const;
  if (theme.platform === "android")
    return (
      <Animated.View
        pointerEvents="none"
        style={[
          behind,
          { backgroundColor: theme.color.surface.conversation.canvas },
          reachAndroid,
        ]}
      />
    );
  if (props.extent <= 0) return null;
  return (
    <>
      <Animated.View pointerEvents="none" style={[behind, reach]}>
        <DockEdge edge={props.extent} still={props.still} />
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", left: 0, right: 0, bottom: 0 }, reach]}
      >
        {/* The timeline is an inverted list: its UIKit edges are the screen's the other way round (`flipped`). */}
        <ScrollEdgeView flipped pointerEvents="none" style={{ flex: 1 }} />
      </Animated.View>
    </>
  );
}

/**
 * The slot above the dock's content (see `ComposerDockProps.strip`): from the layer's top to the composer's top (the soft edge's room
 * above the glass is the content's, so the slot's end reaches into it by `extent`), the strip at its end, drawn over the dock's own
 * layers by its z-index. Its gap above the row is its own padding (none where the row gives way to the sheet's Ask field).
 */
function DockSlot(
  props: r<{
    extent: number;
    field: SharedValue<number>;
    asking: boolean;
    onLayout: ((height: number) => void) | undefined;
    children: ReactNode;
  }>,
) {
  const theme = useTheme();
  const { field } = props;
  // The slot rides on the field's growth by a layout offset, not a transform (a glass host under one stayed where its spring left it). The
  // offset is the slot's own, clip included, so the clip ends at the composer row's top however many lines the field has: a sheet rising
  // in it was drawn over the top third of a two-line field (W4-SHEET-2).
  const raised = useAnimatedStyle(() => ({ top: -field.get() }));
  return (
    <Animated.View
      collapsable={false}
      pointerEvents="box-none"
      style={[
        {
          flex: 1,
          minHeight: 0,
          justifyContent: "flex-end",
          marginBottom: -props.extent,
          zIndex: 1,
          // The strip comes up from behind the field: what is below the glass's top is not drawn, so it is never over the row's words or its buttons.
          overflow: "hidden",
        },
        raised,
      ]}
    >
      <View
        collapsable={false}
        pointerEvents="box-none"
        onLayout={(event: r<LayoutChangeEvent>) =>
          props.onLayout?.(event.nativeEvent.layout.height)
        }
        style={{ paddingBottom: props.asking ? 0 : theme.layout.item }}
      >
        {props.children}
      </View>
    </Animated.View>
  );
}

/**
 * The one dim of the page behind the reply sheet: from the screen's top (the dock is drawn from its bottom, so a screen's height above its
 * top reaches it) to the screen's bottom, whole rows, the gaps between them, the message the sheet answers and the room under the list alike.
 */
function DockDim(props: r<{ side: number; bottom: number }>) {
  const theme = useTheme();
  const window = useWindowDimensions();
  const reduced = useReducedMotion();
  // The menu's own dim fades off over the same time as this one comes on, so the page is dimmed continuously from the menu to the sheet: this
  // one came on in one frame while the menu's had already faded to a clear page (W4-SHEET-4).
  const shown = useSharedValue(reduced.current === true ? 1 : 0);
  // The menu's dim, kept up since Reply, leaves from the frame this one is first drawn in (on the UI thread: the commit that mounts the sheet delays
  // this dim's own start by a few frames, so telling the menu at mount left a clear page between them).
  useAnimatedReaction(
    () => shown.get() > 0.02,
    (on: boolean, was: boolean | null) => {
      if (on && was !== true) scheduleOnRN(fadeMenuDim);
    },
  );
  useEffect(() => {
    shown.set(
      reduced.current === true
        ? 1
        : withTiming(1, { duration: MOTION_ROLES.duration.fade }),
    );
  }, [shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.get() }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: -props.side,
          right: -props.side,
          bottom: -props.bottom,
          top: -window.height,
          backgroundColor: theme.color.scrim.modal,
        },
        fade,
      ]}
    />
  );
}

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
  // iOS: the dock's container reaches above the glass for the system's soft edge (OWN-2); that room is empty, so the dock's height leaves it out.
  const extent = useSoftEdge();
  const soft = extent > 0;
  // The composer floats on the page's 16 pt margins (OWN-2), as every other row of the screen.
  const side = theme.spacing[4];
  const none = useSharedValue(0);
  const room = props.room ?? none;
  const field = props.field?.grown ?? none;
  const slot = props.strip !== undefined && props.strip !== null;
  return (
    <FieldGrowthContext value={props.field ?? null}>
      {/* The dock's layer: the dock's width and the screen's height above its bottom, so the slot above the content is inside it (see
          `strip`). It holds the content at its end, takes no touch itself and draws nothing. */}
      <View
        collapsable={false}
        pointerEvents={props.idle === true ? "none" : "box-none"}
        style={{
          position: "absolute",
          left: side,
          right: side,
          top: 0,
          bottom: props.bottom,
          justifyContent: "flex-end",
        }}
      >
        {slot ? (
          <DockSlot
            extent={extent}
            field={field}
            asking={props.asking === true}
            onLayout={props.onSlotLayout}
          >
            {props.strip}
          </DockSlot>
        ) : null}
        <View
          // The long-press menu on iOS finds the dock by this name, to stay above it (AD5-11); with the soft edge's room above the glass, it is the glass's own box that carries it.
          {...(props.id === undefined || soft ? {} : { nativeID: props.id })}
          collapsable={false}
          pointerEvents="box-none"
          onLayout={(event) =>
            props.onHeight(event.nativeEvent.layout.height - extent)
          }
        >
          <DockBehind
            room={room}
            field={field}
            extent={extent}
            still={props.dimmed}
            side={side}
            bottom={props.bottom}
          />
          {props.dimmed && <DockDim side={side} bottom={props.bottom} />}
          {soft ? (
            <View style={{ paddingTop: extent }}>
              <View
                collapsable={false}
                pointerEvents="box-none"
                {...(props.id === undefined ? {} : { nativeID: props.id })}
              >
                {props.children}
              </View>
            </View>
          ) : (
            props.children
          )}
        </View>
      </View>
    </FieldGrowthContext>
  );
}

/**
 * The conversation's top edge on iOS (C147): a blur of the system's material under the bar, masked by a gradient (`BarBlurView`), with
 * the page's tone as its dimming; under Reduce Transparency, or in a build without the view, the page's plain tone and ramp (`BarFade`).
 */
function TopEdge(props: r<{ header: number }>) {
  const theme = useTheme();
  const status = useSafeAreaInsets().top;
  const reduced = useReducedTransparency();
  const { ramp, blurFade } = COMPOSER.ios;
  if (reduced || !scrollEdgeAvailable())
    return <BarFade header={props.header} />;
  return (
    <BarBlurView
      from="top"
      solid={status}
      ramp={blurFade}
      tone={COLOR_ROLES.surface.conversation.canvas.ios[theme.scheme]}
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height: props.header + ramp,
      }}
    />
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
  const header = useContext(HeaderHeightContext) ?? 0;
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
          flipped
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            // The inverted list's soft edge is asked for by a container over the bar's whole region (`flipped`); a normal page's mark holds nothing.
            height: header > 0 ? header : StyleSheet.hairlineWidth,
          }}
        />
      ) : null}
      <BarUnderContext value={bar}>{props.children}</BarUnderContext>
      {theme.platform === "ios" && header > 0 ? (
        <TopEdge header={header} />
      ) : null}
    </GestureHandlerRootView>
  );
}
