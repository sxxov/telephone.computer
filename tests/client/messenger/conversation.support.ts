import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  draw,
  env,
  iconNames,
  nodes,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
// Loaded for what it puts in place: the native modules behind links, the
// photo viewer and the file opener (NU-08).
import "./media-native.support";

// The conversation's components draw with more of React Native than the
// primitives do (a modal, animated views, the keyboard); ui.support's stand-in
// for it covers them (one stand-in, because the theme loads React Native
// before this module runs), and this module adds FlashList.

// `glyphs` lists the icons drawn, in document order, by their semantic name.
export {
  draw,
  env,
  iconNames as glyphs,
  nodes,
  styleOf,
  symbols,
  text,
  useThemeKind,
};
export type { Component, Node };

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );
const anchor = messenger("src/ui/components/Icon.tsx");
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

await mock.module(resolved("@shopify/flash-list"), () => ({
  FlashList: "FlashList",
}));

/** A component of the app's source, loaded by path (the root typecheck does not compile the app's TSX). */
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

/** Every host element whose accessibility label is exactly this. */
export function labelled(tree: unknown, label: string): Node[] {
  const all: Node[] = [];
  for (const type of [
    "View",
    "Pressable",
    "Text",
    "TextInput",
    "Image",
    "Animated.View",
    "Modal",
  ])
    all.push(...nodes(tree, type));
  return all.filter((node: r<Node>) => node.props.accessibilityLabel === label);
}

/**
 * The bubble itself, the one element a screen reader reads as the message: a
 * button where something acts on it (a long press, a tap), a plain view
 * otherwise.
 */
export function bubbleSurface(tree: unknown): Node {
  const bubble = [...nodes(tree, "Pressable"), ...nodes(tree, "View")].find(
    (node: r<Node>) =>
      node.props.accessible === true &&
      styleOf(node).backgroundColor !== undefined,
  );
  if (bubble === undefined) throw new Error("No bubble");
  return bubble;
}

/** Calls a handler a node was given. */
export function call(
  node: r<Node>,
  name: string,
  ...args: readonly unknown[]
): void {
  const handler = node.props[name];
  if (typeof handler !== "function") throw new Error(`No ${name} handler`);
  (handler as (...values: readonly unknown[]) => void)(...args);
}

/** A bubble as the conversation builds it, with the fields a test names changed. */
export function bubbleFixture(overrides: r<Record<string, unknown>> = {}) {
  return {
    mine: false,
    corners: { topLeft: 18, topRight: 18, bottomRight: 18, bottomLeft: 6 },
    name: null,
    quote: null,
    text: "Lunch at 12, bring the durian",
    removed: false,
    time: "08:44",
    edited: false,
    status: null,
    photo: false,
    label: "Lunch at 12, bring the durian, 08:44",
    ...overrides,
  };
}
