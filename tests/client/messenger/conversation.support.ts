import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  draw,
  env,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";

// The conversation's components draw with more of React Native than the
// primitives do (a modal, animated views, the keyboard); this support module
// registers a fuller stand-in for it on top of ui.support's, and FlashList.

export { draw, env, nodes, styleOf, text, useThemeKind };
export type { Component, Node };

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
}));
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

/** The Lucide icons drawn, in document order, by their glyph name. */
export function glyphs(tree: unknown): string[] {
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value !== "object" || value === null || !("props" in value))
      return;
    const node = value as Node;
    if (typeof node.type === "string" && node.type.startsWith("Lucide:"))
      found.push(node.type.slice("Lucide:".length));
    visit(node.props.children);
  };
  visit(tree);
  return found;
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
