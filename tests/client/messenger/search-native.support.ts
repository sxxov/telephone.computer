import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  env,
  everyNode,
  modifiersOf,
  nodes,
  type Modifier,
  type Node,
} from "./ui.support";

// What the Search and Sources screens need beyond `ui.support`: the native
// form controls (SwiftUI's `Form`, Compose's `LazyColumn` and `ListItem`), the
// system menu and the empty state of SwiftUI, Material's dropdown menu, and the
// router with its `push`, `back` and `Redirect`. A test file imports this right
// after `ui.support` and before it loads any component: it replaces those
// modules' stand-ins with the same ones plus these, because a module's export
// names are fixed when the first component imports it.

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

await mock.module(resolved("@expo/ui/swift-ui"), () => ({
  Host: host("SwiftHost"),
  Button: host("SwiftButton"),
  Text: host("SwiftText"),
  HStack: host("HStack"),
  GlassEffectContainer: host("GlassEffectContainer"),
  Namespace: host("Namespace"),
  VStack: host("VStack"),
  ZStack: host("ZStack"),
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
  Popover: compound("Popover", ["Trigger", "Content"]),
  Toggle: host("Toggle"),
  RNHostView: host("SwiftRNHostView"),
  SwipeActions: compound("SwipeActions", ["Actions"]),
  Menu: host("SwiftMenu"),
  ContentUnavailableView: host("ContentUnavailableView"),
  BottomSheet: host("BottomSheet"),
  Group: host("SwiftGroup"),
  NavigationStack: host("NavigationStack"),
  Toolbar: compound("SwiftToolbar", ["Content"]),
  ToolbarItem: host("ToolbarItem"),
}));
await mock.module(resolved("@expo/ui/swift-ui/modifiers"), () => ({
  headerProminence: modifier("headerProminence", "prominence"),
  accessibilityAddTraits: modifier("accessibilityAddTraits", "traits"),
  background: modifier("background", "style"),
  badge: modifier("badge", "value"),
  scrollContentBackground: modifier("scrollContentBackground", "visibility"),
  scrollEdgeEffectStyle: modifier("scrollEdgeEffectStyle", "style"),
  scrollDismissesKeyboard: modifier("scrollDismissesKeyboard", "mode"),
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
  glassEffectId: modifier("glassEffectId", "id"),
  animation: modifier("animation"),
  Animation: { smooth: () => ({}), interpolatingSpring: () => ({}) },
  lineLimit: modifier("lineLimit", "limit"),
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
  presentationBackground: modifier("presentationBackground", "style"),
  presentationDetents: modifier("presentationDetents", "detents"),
  presentationDragIndicator: modifier(
    "presentationDragIndicator",
    "visibility",
  ),
  presentationBackgroundInteraction: modifier(
    "presentationBackgroundInteraction",
    "interaction",
  ),
  progressViewStyle: modifier("progressViewStyle", "style"),
  shapes: {
    rectangle: () => ({ shape: "rectangle" }),
    capsule: () => ({ shape: "capsule" }),
    circle: () => ({ shape: "circle" }),
    roundedRectangle: (params: unknown) => ({
      shape: "roundedRectangle",
      params,
    }),
  },
  tag: modifier("tag", "tag"),
  tint: modifier("tint", "tint"),
  accessibilityIdentifier: modifier("accessibilityIdentifier", "identifier"),
  listRowBackground: modifier("listRowBackground", "color"),
  listRowInsets: modifier("listRowInsets"),
  listRowSeparator: modifier("listRowSeparator", "visibility"),
  alignmentGuide: modifier("alignmentGuide", "value"),
  listSectionMargins: modifier("listSectionMargins"),
  listSectionSpacing: modifier("listSectionSpacing", "spacing"),
  navigationTitle: modifier("navigationTitle", "title"),
  navigationBarTitleDisplayMode: modifier(
    "navigationBarTitleDisplayMode",
    "displayMode",
  ),
}));
await mock.module(resolved("@expo/ui/jetpack-compose"), () => ({
  Host: host("ComposeHost"),
  Box: host("Box"),
  Column: host("Column"),
  Row: host("Row"),
  FlowRow: host("FlowRow"),
  TooltipBox: Object.assign(host("TooltipBox"), {
    RichTooltip: compound("RichTooltip", ["Title", "Text", "Action"]),
    PlainTooltip: host("PlainTooltip"),
  }),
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
  DropdownMenu: compound("ComposeDropdownMenu", ["Trigger", "Items"]),
  DropdownMenuItem: compound("ComposeMenuItem", [
    "Text",
    "LeadingIcon",
    "TrailingIcon",
  ]),
  Spacer: host("ComposeSpacer"),
  ModalBottomSheet: compound("ModalBottomSheet", ["DragHandle"]),
}));
await mock.module(resolved("@expo/ui/jetpack-compose/modifiers"), () => ({
  // A placeholder button reports its drawn size.
  onSizeChanged: (handler: () => void) => ({
    $type: "onSizeChanged",
    eventListener: handler,
  }),
  background: modifier("background", "color"),
  clickable: (handler: () => void, options?: unknown) => ({
    $type: "clickable",
    eventListener: handler,
    ...(options as object | undefined),
  }),
  clip: modifier("clip", "shape"),
  // A shadow drawn in a shape: the shape and the shadow's blur, spread, offset and opacity.
  dropShadow: (shape: unknown, config: r<Record<string, unknown>>) => ({
    $type: "dropShadow",
    shape,
    ...config,
  }),
  defaultMinSize: modifier("defaultMinSize"),
  fillMaxSize: modifier("fillMaxSize", "fraction"),
  fillMaxWidth: modifier("fillMaxWidth", "fraction"),
  // The native list's events the header reads its scroll from (AD5-4): the handler and the options as given.
  onGloballyPositioned: (handler: (layout: unknown) => void) => ({
    $type: "onGloballyPositioned",
    eventListener: handler,
  }),
  onVisibilityChanged: (
    handler: (visible: boolean) => void,
    options?: unknown,
  ) => ({
    $type: "onVisibilityChanged",
    eventListener: handler,
    ...(options as object | undefined),
  }),
  padding: (start: number, top: number, end: number, bottom: number) => ({
    $type: "padding",
    start,
    top,
    end,
    bottom,
  }),
  semantics: modifier("semantics"),
  Shapes: {
    Circle: { type: "circle" },
    RoundedCorner: (corners: unknown) => ({ type: "roundedCorner", corners }),
  },
  size: (width: number, height: number) => ({
    $type: "size",
    width,
    height,
  }),
  width: modifier("width", "width"),
}));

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
  // The kit's focus hooks (an action area's snackbar lift, a selection bar's takeover): the screen under test is the one on top.
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
  // The navigator's theme (ShellStack): the provider draws its children, and each theme says only whether it is dark.
  ThemeProvider: (props: r<{ children?: unknown }>) => props.children,
  DarkTheme: { dark: true },
  DefaultTheme: { dark: false },
  Redirect: host("Redirect"),
  // Each call is recorded in `env.native.routes`, as "push /memories/sources {...}".
  useRouter: () => ({
    push: (target: unknown) => env.native.routes.push(`push ${href(target)}`),
    replace: (target: unknown) =>
      env.native.routes.push(`replace ${href(target)}`),
    back: () => env.native.routes.push("back"),
    dismissTo: (target: unknown) =>
      env.native.routes.push(`dismissTo ${href(target)}`),
  }),
  useLocalSearchParams: () => env.native.params,
  // A screen in the middle of its stack (FirstRunPage asks).
  useNavigation: () => ({
    getState: () => ({ index: 1 }),
    canGoBack: () => true,
  }),
}));

/** Makes the platform Android, as `message-menu.support` does: the theme follows `useThemeKind`, and symbols draw for this platform. */
export function onAndroid(): void {
  env.system.os = "android";
}

/** Makes the platform iOS again. */
export function onIos(): void {
  env.system.os = "ios";
}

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
 * with a spoken label.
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

/** Everything a form says: its text, and what iOS keeps in a section's title and footer. */
export function sectionsOf(tree: unknown): { title: string; footer: string }[] {
  return nodes(tree, "Section").map((section) => ({
    title: String(section.props.title ?? ""),
    footer: section.props.footer === undefined ? "" : "present",
  }));
}
