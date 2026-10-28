import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

// The native controls of `@expo/ui` do not load outside the app; this module
// puts stand-ins for them in their place, and the primitives render to them.

/** A native modifier, as `@expo/ui` makes one: its type and its parameters. */
export type Modifier = { $type: string; [key: string]: unknown };

/** A button of the system alert with a text field. */
export type PromptButton = {
  text?: string;
  style?: string;
  onPress?: (value?: string) => void;
};

/** One call of the system alert with a text field. */
export type PromptCall = {
  title: string;
  message: string | undefined;
  buttons: readonly PromptButton[];
  type: string;
  defaultValue: string;
  keyboardType: string;
};
// The native controls of `@expo/ui`: each is a component that draws one host element, named for its
// platform ("SwiftButton", "ComposeButton"), so a test sees which control a component chose and with
// what props. A compound component (an alert and its slots) draws its parts the same way.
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
/**
 * Whether the build has the long-press preview module's native view: a test of
 * the system menu that draws without it sets this false, and true again after.
 */
export const contextPreview = { available: true };
/** Whether the build has the app's iOS modules for the segmented control (UL-38) and the scroll edge container: tests flip them. */
export const segmentedControl = { available: true, systemWeights: true };
export const scrollEdge = { available: true };

/** What a native text field keeps: its text, and every text written to it from the app, in order. */
export type NativeText = {
  state: string;
  writes: string[];
  get: () => string;
  set: (next: string) => void;
};

/** The text states a render made, in order: a test reads what the latest one was given and written. */
export const nativeTexts: NativeText[] = [];

function nativeState(initial: string): NativeText {
  const box: NativeText = {
    state: initial,
    writes: [],
    get: () => box.state,
    set: (next: string) => {
      box.state = next;
      box.writes.push(next);
    },
  };
  nativeTexts.push(box);
  return box;
}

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
  // The native form: its sections and rows, and a React Native view hosted in one.
  Form: host("Form"),
  Section: host("Section"),
  Toggle: host("Toggle"),
  RNHostView: host("SwiftRNHostView"),
  Overlay: compound("Overlay", ["Content"]),
  SwipeActions: compound("SwipeActions", ["Actions"]),
  TextField: host("SwiftTextField"),
  LabeledContent: host("LabeledContent"),
  // A system sheet: its anchor is drawn in place, and its content while it is presented.
  BottomSheet: (props: r<Record<string, unknown>>) => ({
    type: "BottomSheet",
    props: {
      ...props,
      children: [
        props.anchor,
        props.isPresented === true ? props.children : null,
      ],
    },
  }),
  // The kit's select menu (DR-01).
  Menu: host("SwiftMenu"),
  // The kit's info popover: its trigger in place, its content beside it.
  Popover: compound("Popover", ["Trigger", "Content"]),
  Group: host("SwiftGroup"),
  // The system context menu the kit draws where the preview module is missing: its trigger, preview and items.
  ContextMenu: compound("ContextMenu", ["Trigger", "Preview", "Items"]),
  NavigationStack: host("NavigationStack"),
  Toolbar: compound("SwiftToolbar", ["Content"]),
  ToolbarItem: host("ToolbarItem"),
  // The chip bar's sideways scroll.
  ScrollView: host("SwiftScrollView"),
}));
// A modifier is what `createModifier` makes: its type and its parameters.
const modifier =
  (type: string, key?: string) =>
  (value?: unknown, extra?: unknown): r<Modifier> => ({
    $type: type,
    ...(key === undefined
      ? (value as object | undefined)
      : { [key]: value, ...(extra === undefined ? {} : { extra }) }),
  });
/** A SwiftUI modifier that takes a handler: the handler, as the native view would call it. */
const swiftEvent = (name: string) => (handler: unknown) => ({
  $type: name,
  eventListener: handler,
});
const SWIFT_EVENTS = {
  onAppear: swiftEvent("onAppear"),
  onGeometryChange: swiftEvent("onGeometryChange"),
  onSubmit: swiftEvent("onSubmit"),
  onTapGesture: swiftEvent("onTapGesture"),
};
/** The shapes a SwiftUI modifier takes. */
const SWIFT_SHAPES = {
  rectangle: () => ({ shape: "rectangle" }),
  capsule: () => ({ shape: "capsule" }),
  circle: () => ({ shape: "circle" }),
  roundedRectangle: (params: unknown) => ({
    shape: "roundedRectangle",
    params,
  }),
};
/** What a SwiftUI scroll view tells its geometry hook's listener. */
type ScrollListener =
  | ((
      geometry: r<{
        contentOffsetX: number;
        contentWidth: number;
        containerWidth: number;
      }>,
    ) => void)
  | undefined;

/** The listener the last scroll view gave its geometry hook, for a test to scroll with. */
export const swiftScroll: { listener: ScrollListener } = {
  listener: undefined,
};
await mock.module(resolved("@expo/ui/swift-ui/modifiers"), () => ({
  headerProminence: modifier("headerProminence", "prominence"),
  accessibilityAddTraits: modifier("accessibilityAddTraits", "traits"),
  accessibilityElement: modifier("accessibilityElement", "children"),
  accessibilityHidden: modifier("accessibilityHidden", "hidden"),
  accessibilityHint: modifier("accessibilityHint", "hint"),
  accessibilityLabel: modifier("accessibilityLabel", "label"),
  autocorrectionDisabled: modifier("autocorrectionDisabled", "disabled"),
  background: modifier("background", "style"),
  badge: modifier("badge", "value"),
  buttonBorderShape: modifier("buttonBorderShape", "shape"),
  buttonStyle: modifier("buttonStyle", "style"),
  contentShape: modifier("contentShape"),
  controlSize: modifier("controlSize", "size"),
  disabled: modifier("disabled", "disabled"),
  fixedSize: modifier("fixedSize"),
  font: modifier("font"),
  foregroundStyle: modifier("foregroundStyle", "style"),
  frame: modifier("frame"),
  gaugeStyle: modifier("gaugeStyle", "style"),
  glassEffect: modifier("glassEffect"),
  glassEffectId: modifier("glassEffectId", "id"),
  animation: modifier("animation"),
  Animation: { smooth: () => ({}), interpolatingSpring: () => ({}) },
  keyboardType: modifier("keyboardType", "keyboardType"),
  labelsHidden: modifier("labelsHidden"),
  lineLimit: modifier("lineLimit", "limit"),
  listRowBackground: modifier("listRowBackground", "color"),
  listRowInsets: modifier("listRowInsets"),
  listRowSeparator: modifier("listRowSeparator", "visibility"),
  alignmentGuide: modifier("alignmentGuide", "value"),
  listSectionMargins: modifier("listSectionMargins"),
  listSectionSpacing: modifier("listSectionSpacing", "spacing"),
  minimumScaleFactor: modifier("minimumScaleFactor", "factor"),
  multilineTextAlignment: modifier("multilineTextAlignment", "alignment"),
  ...SWIFT_EVENTS,
  opacity: modifier("opacity", "opacity"),
  padding: modifier("padding"),
  pickerStyle: modifier("pickerStyle", "style"),
  truncationMode: modifier("truncationMode", "mode"),
  presentationBackgroundInteraction: modifier(
    "presentationBackgroundInteraction",
    "interaction",
  ),
  presentationBackground: modifier("presentationBackground", "style"),
  presentationDetents: modifier("presentationDetents", "detents"),
  scrollContentBackground: modifier("scrollContentBackground", "visibility"),
  scrollEdgeEffectStyle: modifier("scrollEdgeEffectStyle", "style"),
  presentationDragIndicator: modifier(
    "presentationDragIndicator",
    "visibility",
  ),
  progressViewStyle: modifier("progressViewStyle", "style"),
  scrollClipDisabled: modifier("scrollClipDisabled", "disabled"),
  // The scroll view's geometry hook: the listener is kept for a test to scroll with; the modifier is null, as below iOS 18.
  useScrollGeometryChange: (listener: ScrollListener) => {
    swiftScroll.listener = listener;
    return null;
  },
  shapes: SWIFT_SHAPES,
  submitLabel: modifier("submitLabel", "submitLabel"),
  tag: modifier("tag", "tag"),
  textContentType: modifier("textContentType", "textContentType"),
  textInputAutocapitalization: modifier(
    "textInputAutocapitalization",
    "autocapitalization",
  ),
  tint: modifier("tint", "tint"),
  accessibilityIdentifier: modifier("accessibilityIdentifier", "identifier"),
  navigationTitle: modifier("navigationTitle", "title"),
  navigationBarTitleDisplayMode: modifier(
    "navigationBarTitleDisplayMode",
    "displayMode",
  ),
}));
// A control's shape (the profile's tiles, the Ask field's pill): what it was asked to draw.
const SHAPES = {
  RoundedCorner: (props: r<Record<string, unknown>>) => ({
    shape: "roundedCorner",
    ...props,
  }),
  Pill: () => ({ shape: "pill" }),
};
/** The slots of Material's text fields, filled and outlined. */
const FIELD_SLOTS = [
  "Label",
  "Placeholder",
  "SupportingText",
  "LeadingIcon",
  "TrailingIcon",
  "Prefix",
];

await mock.module(resolved("@expo/ui/jetpack-compose"), () => ({
  Host: host("ComposeHost"),
  Box: host("Box"),
  Column: host("Column"),
  Row: host("Row"),
  FlowRow: host("FlowRow"),
  // Material's tooltip box (the kit's info popover): its anchor, and the rich tooltip with its slots.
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
  TextField: compound("TextField", FIELD_SLOTS),
  OutlinedTextField: compound("OutlinedTextField", FIELD_SLOTS),
  // Material's modal bottom sheet, drawn while the screen keeps it in the tree, with its drag handle slot.
  ModalBottomSheet: compound("ModalBottomSheet", ["DragHandle"]),
  // What a text field keeps for itself: its first text, and the stand-in is that text.
  useNativeState: nativeState,
  SingleChoiceSegmentedButtonRow: host("SegmentedButtonRow"),
  SegmentedButton: compound("SegmentedButton", ["Label"]),
  Checkbox: host("Checkbox"),
  Switch: host("ComposeSwitch"),
  LinearProgressIndicator: host("LinearProgress"),
  CircularProgressIndicator: host("CircularProgress"),
  // The native form's list: its items, and a React Native view hosted in one.
  LazyColumn: host("LazyColumn"),
  ListItem: compound("ListItem", [
    "HeadlineContent",
    "SupportingContent",
    "OverlineContent",
    "LeadingContent",
    "TrailingContent",
  ]),
  RNHostView: host("ComposeRNHostView"),
  // The exposed dropdown menu of the country code.
  ExposedDropdownMenuBox: host("ExposedDropdownMenuBox"),
  ExposedDropdownMenu: host("ExposedDropdownMenu"),
  DropdownMenuItem: compound("DropdownMenuItem", [
    "Text",
    "LeadingIcon",
    "TrailingIcon",
  ]),
  // The Material 3 Expressive kit's controls (DR-01).
  DropdownMenu: compound("DropdownMenu", ["Trigger", "Items"]),
  DockedSearchBar: compound("DockedSearchBar", ["Placeholder", "LeadingIcon"]),
  ToggleButton: host("ToggleButton"),
  Spacer: host("ComposeSpacer"),
  RadioButton: host("RadioButton"),
  FloatingActionButton: compound("FloatingActionButton", ["Icon"]),
  ExtendedFloatingActionButton: compound("ExtendedFloatingActionButton", [
    "Icon",
    "Text",
  ]),
  LoadingIndicator: host("LoadingIndicator"),
  ContainedLoadingIndicator: host("ContainedLoadingIndicator"),
  SnackbarHost: host("SnackbarHost"),
  Snackbar: host("ComposeSnackbar"),
  // Material's chips (the kit's Chip and ChipBar), with their slots.
  FilterChip: compound("FilterChip", ["Label", "LeadingIcon", "TrailingIcon"]),
  AssistChip: compound("AssistChip", ["Label", "LeadingIcon", "TrailingIcon"]),
  InputChip: compound("InputChip", ["Label", "Avatar", "TrailingIcon"]),
  Surface: host("ComposeSurface"),
  Shape: SHAPES,
}));
/** The path of one of the app's own native modules' index, as the app imports it. */
const ownModule = (name: string) =>
  realpathSync(
    fileURLToPath(
      new URL(
        `../../../packages/client/messenger/modules/${name}/index.tsx`,
        import.meta.url,
      ),
    ),
  );
// The app's own Material 3 Expressive module (DR-16, UL-07, UL-07b): the expressive menu, buttons, pill chip and search field.
await mock.module(ownModule("material-expressive"), () =>
  Object.fromEntries(
    "MenuButtonView ChipView ButtonView IconButtonView SearchFieldView ConnectedButtonGroupView InfoPopoverView"
      .split(" ")
      .map((name) => [name, host(name)]),
  ),
);
// The app's own iOS module for the message long-press menu (UL-07b): the system context menu over its child.
await mock.module(ownModule("context-preview"), () => ({
  ContextPreviewView: host("ContextPreviewView"),
  contextPreviewAvailable: () => contextPreview.available,
}));

// The app's own iOS modules (UL-38): the segmented control with titles that follow the text size, and the container that gives the page's scroll view its bottom edge effect.
await mock.module(ownModule("segmented-control"), () => ({
  SegmentedControlView: host("SegmentedControlView"),
  segmentedControlAvailable: () => segmentedControl.available,
  segmentedControlSystemWeights: () => segmentedControl.systemWeights,
}));
await mock.module(ownModule("scroll-edge"), () => ({
  ScrollEdgeView: host("ScrollEdgeView"),
  scrollEdgeAvailable: () => scrollEdge.available,
}));
await mock.module(resolved("@expo/ui/jetpack-compose/modifiers"), () => ({
  onSizeChanged: modifier("onSizeChanged", "eventListener"),
  alpha: modifier("alpha", "alpha"),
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
  horizontalScroll: modifier("horizontalScroll"),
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
  menuAnchor: modifier("menuAnchor"),
  IntrinsicSize: { Min: "min", Max: "max" },
  padding: (start: number, top: number, end: number, bottom: number) => ({
    $type: "padding",
    start,
    top,
    end,
    bottom,
  }),
  semantics: modifier("semantics"),
  selectable: (selected: boolean, handler: () => void, role?: string) => ({
    $type: "selectable",
    selected,
    role,
    eventListener: handler,
  }),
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
