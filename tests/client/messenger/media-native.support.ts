import {
  animatedFlatList,
  layoutAnimations,
} from "./reanimated-layout.support";
import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
// Loaded for what it puts in place: the shared React Native stand-in this file
// adds the system alert to.
import "./ui.support";

// The native modules behind the message links, the photo viewer and the file
// opener (NU-08). None loads outside the app; each stand-in records what the
// app asked of it in `media`, in order, so a test reads what the system was
// handed. A module's stand-in cannot gain an export once something has imported
// it, so this file is loaded before the app's code is (`conversation.support`
// loads it).

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

/** A file or folder the stand-in for the file system was asked about. */
type Part = string | { uri: string };

export const media = {
  /** The system alerts shown, in order: "title: message". */
  alerts: [] as string[],
  /** The haptics performed, in order. */
  haptics: [] as string[],
  /** What the share sheet was handed. */
  shared: [] as {
    uri: string;
    options: { mimeType?: string; UTI?: string };
  }[],
  /** What a share answers; a test replaces it to hold or fail it. */
  share: (): Promise<void> => Promise.resolve(),
  /** The platform calls the app made to Swift and Kotlin, in order, with the request each took. */
  platform: [] as { method: string; request: unknown }[],
  /** What a platform call answers (it is encoded as the native side encodes it); a test replaces it to answer otherwise or to throw. */
  answer: (method: string): unknown =>
    method === "openFile" ? { outcome: "shown" } : { cleared: true },
  /** The file system's changes and the platform calls, in the order they happened: "create <folder>", "copy <from> -> <to>", "platform <method>". */
  log: [] as string[],
  /** The values Reanimated animated the photo to with a spring, in order. */
  springs: [] as number[],
};

/** Forgets what a test did. */
export function resetMedia(): void {
  media.alerts.length = 0;
  media.haptics.length = 0;
  media.shared.length = 0;
  media.platform.length = 0;
  media.log.length = 0;
  media.springs.length = 0;
  media.share = () => Promise.resolve();
  media.answer = (method: string) =>
    method === "openFile" ? { outcome: "shown" } : { cleared: true };
}

await mock.module(resolved("expo-image"), () => ({ Image: "Image" }));
await mock.module(resolved("expo-haptics"), () => ({
  AndroidHaptics: { Long_Press: "long-press", Segment_Tick: "segment-tick" },
  ImpactFeedbackStyle: { Light: "light" },
  // A step of a selection, recorded as "selection".
  selectionAsync: () => {
    media.haptics.push("selection");
    return Promise.resolve();
  },
  performAndroidHapticsAsync: (type: string) => {
    media.haptics.push(type);
    return Promise.resolve();
  },
  // iOS's impact haptic, recorded as "impact light".
  impactAsync: (style: string) => {
    media.haptics.push(`impact ${style}`);
    return Promise.resolve();
  },
}));
await mock.module(resolved("expo-sharing"), () => ({
  shareAsync: (
    uri: string,
    options: r<(typeof media.shared)[number]["options"]>,
  ) => {
    media.shared.push({ uri, options: { ...options } });
    return media.share();
  },
}));

// The connector runtime's platform calls, as `appPlatform` makes them: the
// request arrives as JSON, and the answer goes back as JSON.
await mock.module(
  "../../../packages/client/messenger/modules/connector-runtime",
  () => ({
    ConnectorRuntime: {
      callPlatform: async (method: string, request: string) => {
        media.platform.push({ method, request: JSON.parse(request) });
        media.log.push(`platform ${method}`);
        return JSON.stringify(media.answer(method));
      },
    },
  }),
);

const join = (parts: readonly Part[]): string =>
  parts
    .map((part: r<Part>) => (typeof part === "string" ? part : part.uri))
    .join("/");

class Directory {
  readonly uri: string;
  constructor(...parts: readonly Part[]) {
    this.uri = join(parts);
  }
  create(): void {
    media.log.push(`create ${this.uri}`);
  }
}

class File {
  readonly uri: string;
  constructor(...parts: readonly Part[]) {
    this.uri = join(parts);
  }
  copy(to: r<{ uri: string }>): Promise<void> {
    media.log.push(`copy ${this.uri} -> ${to.uri}`);
    return Promise.resolve();
  }
}

await mock.module(resolved("expo-file-system"), () => ({
  Directory,
  File,
  Paths: { cache: new Directory("file:///cache") },
}));

// Reanimated and the gesture handler, which the Android photo viewer moves its
// picture with. A shared value is a cell the rig keeps between renders, a spring
// jumps to its end and is recorded, and a gesture is only its configuration: a
// test calls the callbacks the viewer gave it.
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
  withSpring: (to: number) => {
    media.springs.push(to);
    return to;
  },
  // The kit's pills fade on the UI thread (`Filters`): over at once, its callback called as the animation's end is.
  withTiming: (
    to: number,
    _config: unknown,
    done?: (finished: boolean) => void,
  ) => {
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
  GestureHandlerRootView: (props: r<Record<string, unknown>>) => ({
    type: "GestureHandlerRootView",
    props,
  }),
  GestureDetector: (props: r<Record<string, unknown>>) => ({
    type: "GestureDetector",
    props,
  }),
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

// The system alert: each call is recorded in `media.alerts`.
const reactNative = (await import(resolved("react-native"))) as {
  Alert: Record<string, unknown>;
};
reactNative.Alert.alert = (title: string, message?: string) => {
  media.alerts.push(message === undefined ? title : `${title}: ${message}`);
};

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );

/**
 * A module of the app's `src`, loaded by path once the stand-ins above are in
 * place (a static import of a module that loads React Native or a native
 * module would load it first, because modules with top-level awaits do not
 * hold back their siblings).
 */
export async function loadModule<Module>(path: string): Promise<Module> {
  return (await import(messenger(`src/${path}`))) as Module;
}
