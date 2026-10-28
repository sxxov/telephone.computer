import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
// Loaded for what it puts in place: the shared stand-ins this file replaces
// with supersets, and `env`, which says which platform a component sees.
import { env } from "./conversation.support";

// The native controls the message menus and popovers draw with, added to the
// shared stand-ins of `ui-native.support`. A module's stand-in cannot gain an
// export once something has imported it, so each is written out whole here
// (the shared entries first, then this card's): a control is a host element
// named for the platform it is from ("ContextMenu", "ComposeMenuItem"), with
// the parts of a compound control as `ContextMenu.Items` and the like, so a
// test sees which control a component chose and what it was given.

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

// What ui-native.support put in place for the same modules: the controls the kit's other
// parts draw (its chips, its sheet, its context menu) that this file has no recording
// version of. Each stand-in below starts from these and replaces the ones it records.
const shared = async (specifier: string): Promise<Record<string, unknown>> => ({
  ...((await import(resolved(specifier))) as Record<string, unknown>),
});
const sharedSwiftUi = await shared("@expo/ui/swift-ui");
const sharedSwiftModifiers = await shared("@expo/ui/swift-ui/modifiers");
const sharedCompose = await shared("@expo/ui/jetpack-compose");
const sharedComposeModifiers = await shared(
  "@expo/ui/jetpack-compose/modifiers",
);

await mock.module(resolved("@expo/ui/swift-ui"), () => ({
  ...sharedSwiftUi,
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
  ContextMenu: compound("ContextMenu", ["Trigger", "Preview", "Items"]),
  Popover: compound("Popover", ["Trigger", "Content"]),
  RNHostView: host("RNHostView"),
  Section: host("Section"),
  Toggle: host("Toggle"),
  Menu: host("SwiftMenu"),
  Form: host("Form"),
  LabeledContent: host("LabeledContent"),
  Group: host("SwiftGroup"),
  NavigationStack: host("NavigationStack"),
  Toolbar: compound("SwiftToolbar", ["Content"]),
  ToolbarItem: host("ToolbarItem"),
}));
await mock.module(resolved("@expo/ui/swift-ui/modifiers"), () => ({
  ...sharedSwiftModifiers,
  headerProminence: modifier("headerProminence", "prominence"),
  accessibilityAddTraits: modifier("accessibilityAddTraits", "traits"),
  background: modifier("background", "style"),
  badge: modifier("badge", "value"),
  scrollContentBackground: modifier("scrollContentBackground", "visibility"),
  scrollEdgeEffectStyle: modifier("scrollEdgeEffectStyle", "style"),
  scrollDismissesKeyboard: modifier("scrollDismissesKeyboard", "mode"),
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
  multilineTextAlignment: modifier("multilineTextAlignment", "alignment"),
  onTapGesture: (handler: () => void) => ({
    $type: "onTapGesture",
    eventListener: handler,
  }),
  padding: modifier("padding"),
  pickerStyle: modifier("pickerStyle", "style"),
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
  lineLimit: modifier("lineLimit", "limit"),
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
  ...sharedCompose,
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
  DropdownMenu: compound("ComposeDropdownMenu", ["Trigger", "Items"]),
  DropdownMenuItem: compound("ComposeMenuItem", [
    "Text",
    "LeadingIcon",
    "TrailingIcon",
  ]),
  RNHostView: host("ComposeRNHostView"),
  Surface: host("Surface"),
  Shape: { Pill: () => ({ shape: "pill" }) },
  SnackbarHost: host("SnackbarHost"),
  Snackbar: host("ComposeSnackbar"),
  LazyColumn: host("LazyColumn"),
  ListItem: compound("ListItem", [
    "HeadlineContent",
    "TrailingContent",
    "SupportingContent",
  ]),
}));
await mock.module(resolved("@expo/ui/jetpack-compose/modifiers"), () => ({
  // A placeholder button reports its drawn size.
  onSizeChanged: (handler: () => void) => ({
    $type: "onSizeChanged",
    eventListener: handler,
  }),
  ...sharedComposeModifiers,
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

// What the app announces to a screen reader: the shared stand-in for
// AccessibilityInfo has no `announceForAccessibility`, so this adds one that
// records each announcement, in order.
const reactNative = (await import(resolved("react-native"))) as {
  AccessibilityInfo: Record<string, unknown>;
};
export const announced: string[] = [];
reactNative.AccessibilityInfo.announceForAccessibility = (text: string) => {
  announced.push(text);
};

/** Makes the platform Android, as a component that reads `Platform.OS` sees it; the theme is the test's own (`useThemeKind`). */
export function onAndroid(): void {
  env.system.os = "android";
}

/** Makes the platform iOS again. */
export function onIos(): void {
  env.system.os = "ios";
}
