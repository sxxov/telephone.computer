import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  ICONS,
  type IconName,
} from "../../../packages/client/messenger/src/ui/icons";
import type { Theme } from "../../../packages/client/messenger/src/ui/theme/theme";

// React Native, the native UI modules and the theme hook do not load outside
// the app. The primitives are render-only (AP-21): they are rendered to host
// elements by calling them, with the theme the test picks.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );
const anchor = messenger("src/ui/components/Icon.tsx");
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

await mock.module(resolved("react-native"), () => ({
  View: "View",
  Image: "Image",
  Text: "Text",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Modal: "Modal",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  TextInput: "TextInput",
  Animated: { View: "Animated.View" },
  StyleSheet: {
    create: (styles: unknown) => styles,
    hairlineWidth: 1,
    absoluteFill: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
  },
  useWindowDimensions: () => env.window,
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
await mock.module(resolved("expo-glass-effect"), () => ({
  GlassView: "GlassView",
}));
await mock.module(resolved("react-native-safe-area-context"), () => ({
  useSafeAreaInsets: () => env.insets,
}));
await mock.module(resolved("@expo/ui"), () => ({
  Host: "Host",
  Switch: "Switch",
}));
// The brand artwork (Logo), the progress ring and the Google button draw with
// react-native-svg; each element is a host element.
await mock.module(resolved("react-native-svg"), () => ({
  default: "Svg",
  Svg: "Svg",
  Circle: "Circle",
  Defs: "Defs",
  LinearGradient: "LinearGradient",
  Path: "Path",
  Stop: "Stop",
}));
await mock.module(resolved("expo-apple-authentication"), () => ({
  AppleAuthenticationButton: "AppleAuthenticationButton",
  AppleAuthenticationButtonType: { SIGN_IN: 0, CONTINUE: 1, SIGN_UP: 2 },
  AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
}));
await mock.module(resolved("expo-router"), () => ({ Stack: "Stack" }));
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

export type Node = { type: unknown; props: Record<string, unknown> };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "props" in value;
}

/** Calls function components down to host elements. */
export function render(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(render);
  if (!isNode(value)) return value;
  if (typeof value.type === "function")
    return render((value.type as (props: unknown) => unknown)(value.props));
  return {
    type: value.type,
    props: { ...value.props, children: render(value.props.children) },
  };
}

/** Renders a component to host elements. */
export function draw(component: Component, props: r<Record<string, unknown>>) {
  return render(component(props));
}

/** Every host element of a type, in document order. */
export function nodes(value: unknown, type: string): Node[] {
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => nodes(item, type));
  if (!isNode(value)) return [];
  return [
    ...(value.type === type ? [value] : []),
    ...nodes(value.props.children, type),
  ];
}

/** Every symbol drawn for an icon name, in document order. */
export function symbols(value: unknown, name: IconName): Node[] {
  return nodes(value, "SymbolView").filter(
    (node: r<Node>) => node.props.name === ICONS[name],
  );
}

/** The icon names drawn, in document order (a symbol outside the table is "?"). */
export function iconNames(value: unknown): string[] {
  const names = Object.keys(ICONS);
  return nodes(value, "SymbolView").map(
    (node: r<Node>) =>
      names.find(
        (name: string) => ICONS[name as IconName] === node.props.name,
      ) ?? "?",
  );
}

/** Every host element, in document order. */
export function everyNode(value: unknown): Node[] {
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => everyNode(item));
  if (!isNode(value)) return [];
  return [value, ...everyNode(value.props.children)];
}

export function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(text).join("");
  return isNode(value) ? text(value.props.children) : "";
}

function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style))
    return Object.assign({}, ...style.map(flatten)) as Record<string, unknown>;
  return typeof style === "object" && style !== null
    ? (style as Record<string, unknown>)
    : {};
}

/** A host element's style, flattened; a function style is read unpressed. */
export function styleOf(node: r<Node>): Record<string, unknown> {
  const style = node.props.style;
  return flatten(
    typeof style === "function"
      ? (style as (state: unknown) => unknown)({ pressed: false })
      : style,
  );
}

/** The element's style while pressed. */
export function pressedStyle(node: r<Node>): Record<string, unknown> {
  const style = node.props.style;
  return typeof style === "function"
    ? flatten((style as (state: unknown) => unknown)({ pressed: true }))
    : {};
}

/** The first host element of a type whose text contains the string. */
export function withText(value: unknown, type: string, label: string): Node {
  const found = nodes(value, type).find((node: r<Node>) =>
    text(node).includes(label),
  );
  if (found === undefined) throw new Error(`No ${type} with text ${label}`);
  return found;
}

/** The first Pressable with this accessibility label. */
export function pressable(value: unknown, label: string): Node {
  const found = nodes(value, "Pressable").find(
    (node: r<Node>) => node.props.accessibilityLabel === label,
  );
  if (found === undefined) throw new Error(`No Pressable labelled ${label}`);
  return found;
}

/** The shadow, border and elevation props the design never uses. */
const FORBIDDEN_STYLE = [
  "shadowColor",
  "shadowOpacity",
  "shadowRadius",
  "shadowOffset",
  "boxShadow",
  "elevation",
  "borderWidth",
  "borderColor",
];

/** Style props of any host element that give a shadow or a border. */
export function decorations(value: unknown): string[] {
  return everyNode(value).flatMap((node: r<Node>) =>
    FORBIDDEN_STYLE.filter((key: string) => key in styleOf(node)),
  );
}

/** A pressable's touch height: its drawn height plus the slop above and below. */
export function touchHeight(node: r<Node>): number {
  const style = styleOf(node);
  const drawn = Number(style.height ?? style.minHeight ?? 0);
  const slop = (node.props.hitSlop ?? {}) as { top?: number; bottom?: number };
  return drawn + (slop.top ?? 0) + (slop.bottom ?? 0);
}
