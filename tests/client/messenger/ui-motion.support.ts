import {
  animatedFlatList,
  layoutAnimations,
} from "./reanimated-layout.support";
import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { env } from "./ui.support";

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
  // The animated keyboard as it stands: `height` is negative while the pad is up, as the library's is.
  useReanimatedKeyboardAnimation: () => ({
    height: { value: -keyboard.height },
    progress: { value: keyboard.isVisible ? 1 : 0 },
  }),
  // The handler that follows the keyboard's start: inert here, a test sets what the keyboard is.
  useKeyboardHandler: () => undefined,
  KeyboardController: {
    dismiss: () => Promise.resolve(),
    isVisible: () => keyboard.isVisible,
  },
}));

const react = (await import(resolved("react"))) as {
  useRef: <T>(initial: T) => { current: T };
};
await mock.module(resolved("react-native-reanimated"), () => ({
  ...layoutAnimations,
  default: { View: "Animated.View", FlatList: animatedFlatList },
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
  // The timeline's list end is the sum of two shared values: read when asked.
  useDerivedValue: <T>(read: () => T) => ({
    get value() {
      return read();
    },
  }),
  // The timeline's scroll view reads its offset on its own thread (`ChatScrollView`): inert here.
  useAnimatedRef: () => Object.assign(() => undefined, { current: null }),
  useScrollOffset: () => ({ value: 0 }),
  useAnimatedReaction: () => undefined,
  scrollTo: () => undefined,
  withSequence: (...steps: readonly number[]) => steps.at(-1),
  withSpring: (to: number) => to,
  // A timing on the UI thread: recorded in `env.native.motion` ("timing 1 ui") and over at once, its callback called as the
  // animation's end is (the pills' fade, `Filters`).
  withTiming: (
    to: number,
    _config: unknown,
    done?: (finished: boolean) => void,
  ) => {
    env.native.motion.push(`timing ${String(to)} ui`);
    done?.(true);
    return to;
  },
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
