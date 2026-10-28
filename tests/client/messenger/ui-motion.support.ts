import { layoutAnimations } from "./reanimated-layout.support";
import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The kit's conversation parts (the timeline, the reply sheet, swipe to reply,
// the photo viewer) load keyboard-controller, gesture-handler, Reanimated and
// worklets, so the kit's front door loads them too. These are their plain
// stand-ins, with every export the later, recording ones have
// (`media-native.support.ts`, `native-conversation.support.ts`), so a test that
// only loads the kit gets views named for the library and inert hooks.

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

const host = (type: string) => (props: r<Record<string, unknown>>) => ({
  type,
  props,
});

/** The keyboard the stand-in reports; a test sets it before it renders (it is down by default). */
export const keyboard = { isVisible: false, height: 0 };

await mock.module(resolved("react-native-keyboard-controller"), () => ({
  KeyboardProvider: host("KeyboardProvider"),
  KeyboardChatScrollView: host("KeyboardChatScrollView"),
  KeyboardStickyView: host("KeyboardStickyView"),
  KeyboardGestureArea: host("KeyboardGestureArea"),
  useKeyboardState: <T>(
    select: (state: r<{ isVisible: boolean; height: number }>) => T,
  ): T => select({ ...keyboard }),
  KeyboardController: { dismiss: () => Promise.resolve() },
}));

const react = (await import(resolved("react"))) as {
  useRef: <T>(initial: T) => { current: T };
};
await mock.module(resolved("react-native-reanimated"), () => ({
  ...layoutAnimations,
  default: { View: "Animated.View" },
  useSharedValue: <T>(initial: T) =>
    react.useRef({
      value: initial,
      get() {
        return this.value;
      },
      set(next: T) {
        this.value = next;
      },
    }).current,
  useAnimatedStyle: (style: () => unknown) => style(),
  // The timeline's scroll view reads its offset on its own thread (`ChatScrollView`): inert here.
  useAnimatedRef: () => Object.assign(() => undefined, { current: null }),
  useScrollOffset: () => ({ value: 0 }),
  useAnimatedReaction: () => undefined,
  scrollTo: () => undefined,
  withSpring: (to: number) => to,
}));
await mock.module(resolved("react-native-worklets"), () => ({
  scheduleOnRN: (
    run: (...args: readonly unknown[]) => unknown,
    ...args: readonly unknown[]
  ) => run(...args),
}));
const gesture = (kind: string) => (config: object) => ({ kind, config });
await mock.module(resolved("react-native-gesture-handler"), () => ({
  GestureHandlerRootView: host("GestureHandlerRootView"),
  GestureDetector: host("GestureDetector"),
  usePinchGesture: gesture("pinch"),
  usePanGesture: gesture("pan"),
  useTapGesture: gesture("tap"),
  useSimultaneousGestures: (...gestures: readonly object[]) => ({
    kind: "simultaneous",
    gestures,
  }),
  useExclusiveGestures: (...gestures: readonly object[]) => ({
    kind: "exclusive",
    gestures,
  }),
}));

// The photo in a message and the viewer draw with expo-image, and a long press
// on a bubble plays a haptic: inert stand-ins with the recording ones' exports.
await mock.module(resolved("expo-image"), () => ({ Image: "Image" }));
await mock.module(resolved("expo-haptics"), () => ({
  AndroidHaptics: { Long_Press: "long-press", Segment_Tick: "segment-tick" },
  ImpactFeedbackStyle: { Light: "light" },
  selectionAsync: () => Promise.resolve(),
  performAndroidHapticsAsync: () => Promise.resolve(),
  impactAsync: () => Promise.resolve(),
}));
