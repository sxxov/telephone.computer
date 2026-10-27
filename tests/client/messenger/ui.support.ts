import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Theme } from "../../../packages/client/messenger/src/ui/theme/theme";
import { stackNavigation } from "./navigation.support";
import { allSlots, inRig, newRig } from "./ui-react.support";
import type { PromptButton, PromptCall } from "./ui-native.support";
import { everyNode, render, styleOf, textAncestor } from "./ui-nodes.support";
import { type Href, Stack, hrefPath } from "./ui-router.support";
// Loaded for what they put in place: the hooks, the native controls and the kit's virtualised list.
import "./ui-native.support";
import "./ui-ios-search.support";
import "./ui-motion.support";
import "./ui-list.support";

// What a test reads of a rendered tree is in `ui-nodes.support`, here too.
export * from "./ui-nodes.support";
export type { Modifier, PromptButton, PromptCall } from "./ui-native.support";

// React Native, the native UI modules and the theme hook do not load outside
// the app. The primitives are render-only (AP-21): they are rendered to host
// elements by calling them, with the theme the test picks.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );
const anchor = messenger("src/ui/primitives/Icon.tsx");
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

/** A value an animation moves: setting it is recorded in `env.native.motion` as "set -120". */
class MotionValue {
  value: number;
  constructor(initial: number) {
    this.value = initial;
  }
  setValue(next: number) {
    this.value = next;
    env.native.motion.push(`set ${String(Math.round(next * 100) / 100)}`);
  }
  /** A value read through a mapping: the mapping, and what it gives for the value now (clamped, linear between the stops). */
  interpolate(config: r<{ inputRange: number[]; outputRange: number[] }>) {
    const at = (value: number): number => {
      const [x0 = 0, x1 = 0] = config.inputRange;
      const [y0 = 0, y1 = 0] = config.outputRange;
      if (x1 === x0) return y0;
      const t = Math.min(1, Math.max(0, (value - x0) / (x1 - x0)));
      return y0 + t * (y1 - y0);
    };
    return { interpolation: config, current: at(this.value) };
  }
}

type MotionConfig = r<{ toValue: number; useNativeDriver: boolean }>;

/** An animation of one kind: starting it is recorded, as "timing -390 native" or "spring 0 native", and it ends at once (`env.native.finishes` false ends it unfinished, as a new touch would). */
const animate =
  (kind: string) => (value: wr<MotionValue>, config: MotionConfig) => ({
    start: (done?: (result: r<{ finished: boolean }>) => void) => {
      env.native.motion.push(
        `${kind} ${String(config.toValue)} ${config.useNativeDriver ? "native" : "js"}`,
      );
      value.value = config.toValue;
      done?.({ finished: env.native.finishes });
    },
  });

/** React Native's `StyleSheet.absoluteFill`. */
const FILL = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 };

const animated = {
  View: "Animated.View",
  Value: MotionValue,
  timing: animate("timing"),
  spring: animate("spring"),
};

/** The system's accessibility settings: Reduce Motion is `env.native.reduceMotion`, and a change is fired through `env.native.accessibility`. */
const accessibilityInfo = {
  isReduceMotionEnabled: () => Promise.resolve(env.native.reduceMotion),
  announceForAccessibility: (words: string) => {
    env.native.announced.push(words);
  },
  addEventListener: (event: string, listener: (on: boolean) => void) => {
    env.native.accessibility.set(event, listener);
    return { remove: () => env.native.accessibility.delete(event) };
  },
};

// The system share sheet for a text: each message is recorded in `env.native.shared`.
const shareSheet = {
  share: (content: r<{ message: string }>) => {
    env.native.shared.push(content.message);
    return Promise.resolve({ action: "sharedAction" });
  },
};
// The keyboard's events: a test fires one by calling the listener recorded in
// `env.native.keyboard`; closing it from the app is recorded with the other system events.
const keyboard = {
  addListener: (event: string, listener: () => void) => {
    env.native.keyboard.set(event, listener);
    return { remove: () => env.native.keyboard.delete(event) };
  },
  dismiss: () => {
    env.native.events.push("keyboard dismissed");
  },
};
await mock.module(resolved("react-native"), () => ({
  unstable_TextAncestorContext: textAncestor,
  View: "View",
  Image: "Image",
  Text: "Text",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Modal: "Modal",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  TextInput: "TextInput",
  Animated: animated,
  AccessibilityInfo: accessibilityInfo,
  StyleSheet: {
    create: (styles: unknown) => styles,
    hairlineWidth: 1,
    absoluteFill: FILL,
  },
  // The system alert with a text field: each call is recorded in `env.native.prompts`.
  Alert: {
    prompt: (
      title: string,
      message: string | undefined,
      buttons: readonly PromptButton[],
      type: string,
      defaultValue: string,
      keyboardType: string,
    ) => {
      env.native.prompts.push({
        title,
        message,
        buttons,
        type,
        defaultValue,
        keyboardType,
      });
    },
  },
  // The gesture a view is swiped with: the handlers a view is given are the
  // config itself, so a test calls `onPanResponderRelease` and the rest directly.
  PanResponder: {
    create: (config: r<Record<string, unknown>>) => ({ panHandlers: config }),
  },
  // Opening a link: each call is recorded in `env.native.opened`, and what it answers is a test's to set.
  Linking: {
    openURL: (url: string) => {
      env.native.opened.push(url);
      return env.native.open(url);
    },
  },
  Share: shareSheet,
  // Android's Back: a test presses it by calling the listener recorded in `env.native.back`.
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      env.native.back.push(listener);
      return {
        remove: () => {
          env.native.back.splice(env.native.back.indexOf(listener), 1);
        },
      };
    },
  },
  Keyboard: keyboard,
  useWindowDimensions: () => env.window,
  // One pixel per point: a line height stays what the theme says.
  PixelRatio: { get: () => 1 },
  // The system appearance and platform, for the real `useTheme` (see `realUseTheme`).
  useColorScheme: () => env.system.scheme,
  Platform: {
    get OS() {
      return env.system.os;
    },
  },
  // What React Native returns on iOS: an opaque value that holds the names.
  PlatformColor: (...names: readonly string[]) => ({ semantic: names }),
  DynamicColorIOS: (colors: r<{ light: string; dark: string }>) => ({
    dynamic: colors,
  }),
}));
// Each symbol the app draws is a host element named "SymbolView", so a test can
// see which symbol was drawn and how: its `name` is the `ICONS` entry (see
// `symbols`). A Material Symbol drawn to an image is recorded in `env.native`.
await mock.module(resolved("expo-symbols"), () => ({
  SymbolView: (props: r<Record<string, unknown>>) => ({
    type: "SymbolView",
    props,
  }),
  unstable_getMaterialSymbolSourceAsync: (
    symbol: string,
    size: number,
    color: string,
  ) => {
    env.native.drawn.push({ symbol, size, color });
    return env.native.draw(symbol, size, color);
  },
}));
// The font Android draws Material Symbols with, and the splash: what the app
// asks of them is recorded in `env.native`, in order.
await mock.module(resolved("expo-symbols/androidWeights/regular"), () => ({
  default: { name: "MaterialSymbols_400Regular", font: 7 },
}));
await mock.module(resolved("expo-font"), () => ({
  loadAsync: (fonts: unknown) => {
    env.native.events.push("font");
    env.native.fonts.push(fonts);
    return env.native.fontLoad();
  },
}));
await mock.module(resolved("expo-splash-screen"), () => ({
  preventAutoHideAsync: () => {
    env.native.events.push("prevent");
    return Promise.resolve(true);
  },
  hideAsync: () => {
    env.native.events.push("hide");
    return Promise.resolve();
  },
}));
// Sentry loads React Native's app registry, which is not here; what the app
// reports is recorded in `env.native.reported`.
await mock.module(resolved("@sentry/react-native"), () => ({
  captureException: (error: unknown) => {
    env.native.reported.push(error);
  },
  // Started with the options it is given; the root component comes back as it went in.
  init: (options: unknown) => {
    env.native.started.push(options);
  },
  wrap: (root: unknown) => root,
}));
await mock.module(resolved("react-native-safe-area-context"), () => ({
  SafeAreaProvider: "SafeAreaProvider",
  useSafeAreaInsets: () => env.insets,
}));
// The clipboard: each text the app copies is recorded in `env.native.copied`, and what the system answers is
// `env.native.copy` (a test replaces it to refuse).
await mock.module(resolved("expo-clipboard"), () => ({
  setStringAsync: (text: string) => {
    env.native.copied.push(text);
    return env.native.copy(text);
  },
}));
// The universal text field (`TextInput`) is a host element named for it.
await mock.module(resolved("@expo/ui"), () => ({
  Host: "Host",
  Switch: "Switch",
  TextInput: "TextInput",
}));
// The brand artwork (Logo), the progress ring and the Google button draw with
// react-native-svg; each element is a host element.
await mock.module(resolved("react-native-svg"), () => ({
  default: "Svg",
  // The vector image is "SvgImage": React Native's own is "Image".
  Image: "SvgImage",
  ...Object.fromEntries(
    [...["Svg", "Circle", "ClipPath", "Defs", "G", "LinearGradient", "Mask"]]
      .concat(["Path", "RadialGradient", "Rect", "Stop"])
      .map((name: string) => [name, name]),
  ),
}));
await mock.module(resolved("expo-apple-authentication"), () => ({
  AppleAuthenticationButton: "AppleAuthenticationButton",
  AppleAuthenticationButtonType: { SIGN_IN: 0, CONTINUE: 1, SIGN_UP: 2 },
  AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
}));
// The hooks as the rig runs them (the module `react` is mocked by now): a focus effect is an effect of the screen on top.
const { useEffect: runEffect } = (await import(resolved("react"))) as {
  useEffect: (run: () => void | (() => void), deps: readonly unknown[]) => void;
};
await mock.module(resolved("expo-router"), () => ({
  Stack,
  // The screen on top (`env.native.focused`) runs its focus effect, and cleans it up when another screen opens over it.
  useFocusEffect: (effect: () => void | (() => void)) =>
    runEffect(
      () => (env.native.focused ? effect() : undefined),
      [effect, env.native.focused],
    ),
  // Whether the screen under test is the screen on top.
  useIsFocused: () => env.native.focused,
  // The navigator's theme (ShellStack): the provider draws its children, and each theme says only whether it is dark.
  ThemeProvider: (props: r<{ value: unknown; children?: unknown }>) => {
    env.native.navigationThemes.push(props.value);
    return props.children;
  },
  DarkTheme: { dark: true },
  DefaultTheme: { dark: false },
  // Navigation: what a screen asked the router for is recorded in `env.native.routes`, and its params are `env.native.params`.
  useRouter: () => ({
    replace: (href: string) => env.native.routes.push(`replace ${href}`),
    // A typed href (`{ pathname: "/a/[id]", params: { id } }`) is recorded as the path it opens ("push /a/7").
    push: (href: Href) => env.native.routes.push(`push ${hrefPath(href)}`),
    back: () => env.native.routes.push("back"),
  }),
  // The screen's own stack: `env.native.stack` says where in it the screen is and whether it can go back.
  useNavigation: () => stackNavigation(env.native.stack),
  useLocalSearchParams: () => env.native.params,
}));
await mock.module(messenger("src/ui/theme/useTheme.ts"), () => ({
  useTheme: () => env.theme,
}));

// The theme module reads React Native's colour helpers, so it loads only now,
// after the mocks above.
const { selectTheme } =
  await import("../../../packages/client/messenger/src/ui/theme/theme");

/**
 * A platform and appearance. "ios-glass" and "ios-opaque" are the names tests
 * outside the kit still use from before the theme followed the system
 * appearance (NU-01 removed the transparency store, so they are both iOS
 * light); a rename of them waits until no card is editing those tests.
 */
export type ThemeKind =
  "ios" | "ios-dark" | "android" | "android-dark" | "ios-glass" | "ios-opaque";

const THEMES: Record<ThemeKind, Theme> = {
  ios: selectTheme("ios", "light"),
  "ios-dark": selectTheme("ios", "dark"),
  android: selectTheme("android", "light"),
  "android-dark": selectTheme("android", "dark"),
  "ios-glass": selectTheme("ios", "light"),
  "ios-opaque": selectTheme("ios", "light"),
};

/** What the mocked hooks return; tests set it before rendering. */
export const env = {
  theme: THEMES.ios,
  window: { width: 390, height: 800, fontScale: 1 },
  insets: { top: 54, bottom: 34, left: 0, right: 0 },
  /** The native modules behind symbols and the splash: what they were asked, and what they answer. */
  native: {
    /** Material Symbols drawn to images, in the order asked. */
    drawn: [] as { symbol: string; size: number; color: string }[],
    /** What drawing a Material Symbol gives; a test replaces it. */
    draw: (symbol: string, size: number, color: string): Promise<unknown> =>
      Promise.resolve({ uri: `${symbol}:${String(size)}:${color}` }),
    /** The fonts loaded and what the splash was asked, in order ("font", "prevent", "hide"). */
    fonts: [] as unknown[],
    events: [] as string[],
    /** What loading the font gives; a test replaces it to hold or fail it. */
    fontLoad: (): Promise<void> => Promise.resolve(),
    /** The system alerts with a text field that were shown, in order. */
    prompts: [] as PromptCall[],
    /** The errors the app reported to Sentry, in order. */
    reported: [] as unknown[],
    /** The options Sentry was started with, in order. */
    started: [] as unknown[],
    /** Every value set and animation started, in order, and whether an animation ends finished. */
    motion: [] as string[],
    finishes: true,
    /** Whether the system asks for less motion, and the settings listeners the app is listening with. */
    reduceMotion: false,
    accessibility: new Map<string, (on: boolean) => void>(),
    /** The navigator themes the stacks were given, in order. */
    navigationThemes: [] as unknown[],
    /** The routes a screen sent the router to, in order, and the params of the screen under test. */
    routes: [] as string[],
    params: {} as Record<string, string | undefined>,
    /** Where the screen under test is in its own stack, and whether the app can go back from it. */
    stack: { index: 1, canGoBack: true },
    /** The screen under test is the screen on top: a screen opened over it leaves it mounted, unfocused. */
    focused: true,
    /** The keyboard listeners the app is listening with, by event name. */
    keyboard: new Map<string, () => void>(),
    /** The Back listeners the app is listening with, newest last. */
    back: [] as (() => boolean)[],
    /** The links the app opened, in order, and what opening one answers (a test replaces it to fail). */
    opened: [] as string[],
    open: (_url: string): Promise<unknown> => Promise.resolve(true),
    /** The texts the app handed to the share sheet, in order. */
    shared: [] as string[],
    /** What the app asked a screen reader to announce, in order. */
    announced: [] as string[],
    /** The texts the app put on the clipboard, in order, and what the system answers (a test replaces it to refuse). */
    copied: [] as string[],
    copy: (_text: string): Promise<boolean> => Promise.resolve(true),
  },
  /** What React Native says of the system: the platform and its appearance (null before it settles). */
  system: {
    os: "ios" as "ios" | "android",
    scheme: "light" as "light" | "dark" | null | undefined,
  },
};

export function useThemeKind(kind: ThemeKind): void {
  env.theme = THEMES[kind];
}

/**
 * The app's own `useTheme`, which every other test replaces with a mock: it
 * reads the platform and appearance from `env.system`. A query on the path
 * makes it a module of its own, outside the mock.
 */
export const realUseTheme = (
  (await import(`${messenger("src/ui/theme/useTheme.ts")}?real`)) as {
    useTheme: () => Theme;
  }
).useTheme;

/** The theme of a kind, without making it the one the mocked hook returns. */
export function themeOf(kind: ThemeKind): Theme {
  return THEMES[kind];
}

const react = (await import(resolved("react"))) as {
  createElement: (type: unknown, props: r<Record<string, unknown>>) => unknown;
};

/** A React element, from the app's own copy of React. */
export const createElement = react.createElement;

/** A component, loaded by path: the root typecheck does not compile the app's TSX. */
export type Component = (props: r<Record<string, unknown>>) => unknown;

export async function load<Name extends string>(
  path: string,
  name: Name,
): Promise<Component> {
  const module = (await import(messenger(`src/ui/${path}`))) as Record<
    string,
    Component
  >;
  const component = module[name];
  if (component === undefined) throw new Error(`No export ${name} in ${path}`);
  return component;
}

/** A component from anywhere in the app's `src`, loaded by path, rendered with the same mocks. */
export async function loadSource<Name extends string>(
  path: string,
  name: Name,
): Promise<Component> {
  const module = (await import(messenger(`src/${path}`))) as Record<
    string,
    Component
  >;
  const component = module[name];
  if (component === undefined) throw new Error(`No export ${name} in ${path}`);
  return component;
}

/**
 * Renders a component to host elements, in a rig of its own: its refs and
 * state start empty and its effects are not run (`mount` runs them).
 */
export function draw(component: Component, props: r<Record<string, unknown>>) {
  return mount(component, props).tree;
}

/** A mounted component: render it again with new props, run its effects, take it away. */
export type Mounted = {
  /** The host elements of the latest render. */
  readonly tree: unknown;
  /** Renders again with these props (the rig's refs and state are kept). */
  update(props: r<Record<string, unknown>>): void;
  /**
   * Runs the effects the renders asked for, as React does after committing,
   * and renders again for as long as they changed state.
   */
  flush(): void;
  /** Runs the effects' clean-ups. */
  unmount(): void;
};

export function mount(
  component: Component,
  first: r<Record<string, unknown>>,
): Mounted {
  const own = newRig();
  let props = first;
  const run = (): unknown =>
    inRig(own, () => {
      own.cursor = 0;
      own.effectCursor = 0;
      own.pending = [];
      own.dirty = false;
      return render(component(props));
    });
  const mounted: { tree: unknown } & Omit<Mounted, "tree"> = {
    tree: run(),
    update(next) {
      props = next;
      mounted.tree = run();
    },
    flush() {
      for (let round = 0; round < 10; round++) {
        const effects = own.pending;
        own.pending = [];
        inRig(own, () => {
          for (const effect of effects) effect();
        });
        if (!own.dirty) return;
        mounted.tree = run();
      }
      throw new Error("A rig kept rendering");
    },
    unmount() {
      for (const slot of allSlots(own)) slot.cleanup?.();
    },
  };
  return {
    get tree() {
      return mounted.tree;
    },
    update: mounted.update,
    flush: mounted.flush,
    unmount: mounted.unmount,
  };
}
