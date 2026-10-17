import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  env,
  everyNode,
  modifiersOf,
  nodes,
  text,
  type Modifier,
  type Node,
} from "./ui.support";

// What the native Space screens need beyond `ui.support`: the form controls of
// `@expo/ui` (the SwiftUI `Form`, Compose's `LazyColumn` and `ListItem`, the
// universal text field) and the router's navigation. A test file imports this
// right after `ui.support` and before it loads any component: it replaces
// those modules' stand-ins with the same ones plus these, because a module's
// export names are fixed when the first component imports it.

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/components/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

const host = (type: string) => (props: r<Record<string, unknown>>) => ({
  type,
  props,
});
const compound = (type: string, parts: readonly string[]) =>
  Object.assign(
    host(type),
    Object.fromEntries(
      parts.map((part: string) => [part, host(`${type}.${part}`)]),
    ),
  );
const modifier =
  (type: string, key?: string) => (value?: unknown, extra?: unknown) => ({
    $type: type,
    ...(key === undefined
      ? (value as object | undefined)
      : { [key]: value, ...(extra === undefined ? {} : { extra }) }),
  });

await mock.module(resolved("@expo/ui"), () => ({
  Host: "Host",
  Switch: "Switch",
  TextInput: host("TextInput"),
}));
await mock.module(resolved("@expo/ui/swift-ui"), () => ({
  Host: host("SwiftHost"),
  Button: host("SwiftButton"),
  Text: host("SwiftText"),
  HStack: host("HStack"),
  VStack: host("VStack"),
  Image: host("SwiftImage"),
  Picker: host("Picker"),
  ProgressView: host("ProgressView"),
  Gauge: host("Gauge"),
  Spacer: host("Spacer"),
  Alert: compound("SwiftAlert", ["Trigger", "Actions", "Message"]),
  ConfirmationDialog: compound("ConfirmationDialog", [
    "Trigger",
    "Actions",
    "Message",
  ]),
  Form: host("Form"),
  Section: host("Section"),
  Toggle: host("Toggle"),
  GlassEffectContainer: host("GlassEffectContainer"),
  RNHostView: host("SwiftRNHostView"),
  SwipeActions: compound("SwipeActions", ["Actions"]),
}));
await mock.module(resolved("@expo/ui/swift-ui/modifiers"), () => ({
  accessibilityElement: modifier("accessibilityElement", "children"),
  accessibilityLabel: modifier("accessibilityLabel", "label"),
  buttonBorderShape: modifier("buttonBorderShape", "shape"),
  buttonStyle: modifier("buttonStyle", "style"),
  contentShape: modifier("contentShape"),
  controlSize: modifier("controlSize", "size"),
  disabled: modifier("disabled", "disabled"),
  font: modifier("font"),
  foregroundStyle: modifier("foregroundStyle", "style"),
  frame: modifier("frame"),
  gaugeStyle: modifier("gaugeStyle", "style"),
  glassEffect: modifier("glassEffect"),
  listRowBackground: modifier("listRowBackground", "color"),
  listRowInsets: modifier("listRowInsets"),
  listRowSeparator: modifier("listRowSeparator", "visibility"),
  multilineTextAlignment: modifier("multilineTextAlignment", "alignment"),
  onAppear: (handler: () => void) => ({
    $type: "onAppear",
    eventListener: handler,
  }),
  onTapGesture: (handler: () => void) => ({
    $type: "onTapGesture",
    eventListener: handler,
  }),
  padding: modifier("padding"),
  pickerStyle: modifier("pickerStyle", "style"),
  progressViewStyle: modifier("progressViewStyle", "style"),
  shapes: { rectangle: () => ({ shape: "rectangle" }) },
  tag: modifier("tag", "tag"),
  tint: modifier("tint", "tint"),
}));
await mock.module(resolved("@expo/ui/jetpack-compose"), () => ({
  Host: host("ComposeHost"),
  Box: host("Box"),
  Column: host("Column"),
  Row: host("Row"),
  Button: host("ComposeButton"),
  FilledTonalButton: host("FilledTonalButton"),
  TextButton: host("TextButton"),
  IconButton: host("IconButton"),
  FilledTonalIconButton: host("FilledTonalIconButton"),
  Icon: host("ComposeIcon"),
  Text: host("ComposeText"),
  AlertDialog: compound("AlertDialog", [
    "Title",
    "Text",
    "ConfirmButton",
    "DismissButton",
  ]),
  TextField: compound("TextField", ["Label"]),
  useNativeState: (initial: string) => ({ state: initial }),
  SingleChoiceSegmentedButtonRow: host("SegmentedButtonRow"),
  SegmentedButton: compound("SegmentedButton", ["Label"]),
  Checkbox: host("Checkbox"),
  LinearProgressIndicator: host("LinearProgress"),
  CircularProgressIndicator: host("CircularProgress"),
  LazyColumn: host("LazyColumn"),
  ListItem: compound("ListItem", [
    "HeadlineContent",
    "SupportingContent",
    "OverlineContent",
    "LeadingContent",
    "TrailingContent",
  ]),
  RNHostView: host("ComposeRNHostView"),
  Switch: host("ComposeSwitch"),
}));
await mock.module(resolved("@expo/ui/jetpack-compose/modifiers"), () => ({
  background: modifier("background", "color"),
  clickable: (handler: () => void, options?: unknown) => ({
    $type: "clickable",
    eventListener: handler,
    ...(options as object | undefined),
  }),
  clip: modifier("clip", "shape"),
  defaultMinSize: modifier("defaultMinSize"),
  fillMaxSize: modifier("fillMaxSize", "fraction"),
  fillMaxWidth: modifier("fillMaxWidth", "fraction"),
  IntrinsicSize: { Min: "min", Max: "max" },
  padding: (start: number, top: number, end: number, bottom: number) => ({
    $type: "padding",
    start,
    top,
    end,
    bottom,
  }),
  semantics: modifier("semantics"),
  toggleable: (
    value: boolean,
    handler: () => void,
    options?: r<{ role?: string }>,
  ) => ({
    $type: "toggleable",
    value,
    role: options?.role,
    eventListener: handler,
  }),
  Shapes: {
    Circle: { type: "circle" },
    RoundedCorner: (corners: unknown) => ({ type: "roundedCorner", corners }),
  },
  size: (width: number, height: number) => ({
    $type: "size",
    width,
    height,
  }),
  weight: modifier("weight", "weight"),
  width: modifier("width", "width"),
}));

/** Where the router was sent, and whether it has a screen behind this one. */
export const router = { canGoBack: true };

const href = (target: unknown): string =>
  typeof target === "string"
    ? target
    : `${String((target as { pathname: string }).pathname)} ${JSON.stringify((target as { params?: unknown }).params ?? {})}`;
const stackPart = (type: string) => (props: r<Record<string, unknown>>) => ({
  type,
  props,
});
const Stack = Object.assign(stackPart("Stack"), {
  Screen: stackPart("Stack.Screen"),
  Title: stackPart("Stack.Title"),
  SearchBar: stackPart("Stack.SearchBar"),
  Toolbar: Object.assign(stackPart("Stack.Toolbar"), {
    Button: stackPart("Stack.Toolbar.Button"),
    Menu: stackPart("Stack.Toolbar.Menu"),
    MenuAction: stackPart("Stack.Toolbar.MenuAction"),
    View: stackPart("Stack.Toolbar.View"),
    Badge: stackPart("Stack.Toolbar.Badge"),
    Spacer: stackPart("Stack.Toolbar.Spacer"),
  }),
});
await mock.module(resolved("expo-router"), () => ({
  Stack,
  // Each call is recorded in `env.native.routes`, as "push /groups/new/chats".
  useRouter: () => ({
    push: (target: unknown) => env.native.routes.push(`push ${href(target)}`),
    replace: (target: unknown) =>
      env.native.routes.push(`replace ${href(target)}`),
    back: () => env.native.routes.push("back"),
    dismissTo: (target: unknown) =>
      env.native.routes.push(`dismissTo ${href(target)}`),
    canGoBack: () => router.canGoBack,
  }),
  useLocalSearchParams: () => env.native.params,
}));

/** What a native form row is, as a test reads it: what a screen reader calls it, and its press. */
export type FormRowNode = {
  label: string;
  node: Node;
  /** Presses the row; undefined for a row that is information. */
  press: (() => void) | undefined;
  disabled: boolean;
};

/**
 * The rows of a native form in document order, on either platform: a SwiftUI
 * button (or an information row, a combined `HStack`) and a Compose list item
 * with a spoken label. A swipe's button has no accessibility label, so it is
 * not a row.
 */
export function formRows(tree: unknown): FormRowNode[] {
  return everyNode(tree).flatMap((node: r<Node>): FormRowNode[] => {
    const modifiers = modifiersOf(node);
    const find = (type: string) =>
      modifiers.find((candidate: r<Modifier>) => candidate.$type === type);
    if (node.type === "SwiftButton" && find("accessibilityLabel") !== undefined)
      return [
        {
          label: String(find("accessibilityLabel")?.label),
          node,
          press: node.props.onPress as () => void,
          disabled: find("disabled")?.disabled === true,
        },
      ];
    if (node.type === "HStack" && find("accessibilityElement") !== undefined)
      return [
        {
          label: String(find("accessibilityLabel")?.label),
          node,
          press: undefined,
          disabled: false,
        },
      ];
    if (node.type === "ListItem" && find("semantics") !== undefined) {
      const click = find("clickable");
      return [
        {
          label: String(find("semantics")?.contentDescription),
          node,
          press: click?.eventListener as (() => void) | undefined,
          disabled: click === undefined,
        },
      ];
    }
    return [];
  });
}

/** The row with this spoken label. */
export function rowOf(tree: unknown, label: string): FormRowNode {
  const found = formRows(tree).find((row) => row.label === label);
  if (found === undefined) throw new Error(`No row labelled ${label}`);
  return found;
}

/** Presses the row with this spoken label. */
export function pressRow(tree: unknown, label: string): void {
  const row = rowOf(tree, label);
  if (row.press === undefined) throw new Error(`Row ${label} takes no press`);
  row.press();
}

/** The primary button of a screen: the last Pressable, as BottomAction draws it last. */
export function primary(tree: unknown): Node {
  const buttons = nodes(tree, "Pressable");
  return buttons[buttons.length - 1]!;
}

/** The progress bar of a given label: a View on a page, and a native row in a form. */
export const progress = (tree: unknown, label: string) =>
  nodes(tree, "View").find(
    (node) =>
      node.props.accessibilityRole === "progressbar" &&
      node.props.accessibilityLabel === label,
  );

/** Everything a screen says: its text, and what iOS keeps in a section's title and footer. */
export function said(tree: unknown): string {
  return [
    text(tree),
    ...nodes(tree, "Section").flatMap((section) => [
      String(section.props.title ?? ""),
      text(section.props.footer),
    ]),
  ].join("\n");
}

/** The bar button with this text or label, in either side of the native bar. */
export function barButton(tree: unknown, label: string): Node {
  const found = nodes(tree, "Stack.Toolbar.Button").find(
    (node) => text(node) === label || node.props.accessibilityLabel === label,
  );
  if (found === undefined) throw new Error(`No bar button ${label}`);
  return found;
}

/** A native wait of a given label (the system spinner with its words). */
export const waitFor = (tree: unknown, label: string) =>
  nodes(tree, "View").filter(
    (node) =>
      node.props.accessibilityRole === "progressbar" &&
      node.props.accessibilityLabel === label,
  );

/** Calls a handler prop of a host element. */
export const call = (
  node: r<Node>,
  prop = "onPress",
  ...args: readonly unknown[]
) => (node.props[prop] as (...args: readonly unknown[]) => void)(...args);
