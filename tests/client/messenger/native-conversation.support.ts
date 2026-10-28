import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
// Loaded for what they put in place: the shared stand-ins this file replaces
// with supersets, and `env`, which says which platform a component sees.
import "./conversation.support";

export { onAndroid, onIos } from "./message-menu.support";

// The native pieces the composer, the timeline and the reply sheet draw with:
// keyboard-controller's views and hooks, and the SwiftUI and Compose controls
// of the composer's glass group and the sheet. A module's stand-in cannot gain
// an export once something has imported it, so each is written out whole here
// (the shared entries first, then this card's): a control is a host element
// named for the platform it is from ("SwiftHost", "ContextMenu"), with the
// parts of a compound control as `ContextMenu.Items` and the like, so a test
// sees which control a component chose and what it was given.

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
  GlassEffectContainer: host("GlassEffectContainer"),
  Namespace: host("Namespace"),
  BottomSheet: host("SwiftBottomSheet"),
  Group: host("SwiftGroup"),
  TextField: host("SwiftTextField"),
  NavigationStack: host("NavigationStack"),
  Toolbar: compound("SwiftToolbar", ["Content"]),
  ToolbarItem: host("ToolbarItem"),
}));
await mock.module(resolved("@expo/ui/swift-ui/modifiers"), () => ({
  ...sharedSwiftModifiers,
  headerProminence: modifier("headerProminence", "prominence"),
  accessibilityAddTraits: modifier("accessibilityAddTraits", "traits"),
  badge: modifier("badge", "value"),
  scrollContentBackground: modifier("scrollContentBackground", "visibility"),
  scrollEdgeEffectStyle: modifier("scrollEdgeEffectStyle", "style"),
  scrollDismissesKeyboard: modifier("scrollDismissesKeyboard", "mode"),
  accessibilityHint: modifier("accessibilityHint", "hint"),
  accessibilityIdentifier: modifier("accessibilityIdentifier", "identifier"),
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
  onSubmit: (handler: () => void) => ({
    $type: "onSubmit",
    eventListener: handler,
  }),
  submitLabel: modifier("submitLabel", "submitLabel"),
  padding: modifier("padding"),
  pickerStyle: modifier("pickerStyle", "style"),
  progressViewStyle: modifier("progressViewStyle", "style"),
  background: (style: unknown, shape?: unknown) => ({
    $type: "background",
    style,
    shape,
  }),
  shapes: {
    rectangle: () => ({ shape: "rectangle" }),
    circle: () => ({ shape: "circle" }),
    roundedRectangle: (params: unknown) => ({
      shape: "roundedRectangle",
      params,
    }),
    capsule: () => ({ shape: "capsule" }),
  },
  tag: modifier("tag", "tag"),
  tint: modifier("tint", "tint"),
  lineLimit: modifier("lineLimit", "limit"),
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
  TextField: compound("TextField", [
    "Label",
    "Placeholder",
    "LeadingIcon",
    "TrailingIcon",
  ]),
  // What a native field keeps for itself: its first text, and what the app writes to it.
  useNativeState: (initial: string) => {
    const box = {
      state: initial,
      writes: [] as string[],
      set: (next: string) => {
        box.state = next;
        box.writes.push(next);
      },
    };
    return box;
  },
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
  ModalBottomSheet: host("ModalBottomSheet"),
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

/** What the keyboard is doing, as keyboard-controller's hooks report it: a test sets it before rendering. */
export const keyboard = {
  state: { isVisible: false, height: 0 },
  /** Each `KeyboardController.dismiss()` call, in order. */
  dismissed: 0,
};

// keyboard-controller's views are host elements named for them, so a test sees
// what each was given; its state hook reads `keyboard.state`, and its
// controller records a dismissal.
await mock.module(resolved("react-native-keyboard-controller"), () => ({
  KeyboardProvider: host("KeyboardProvider"),
  KeyboardChatScrollView: host("KeyboardChatScrollView"),
  KeyboardStickyView: host("KeyboardStickyView"),
  KeyboardGestureArea: host("KeyboardGestureArea"),
  useKeyboardState: <T>(select: (state: r<typeof keyboard.state>) => T): T =>
    select(keyboard.state),
  // The animated keyboard as it stands: `height` is negative while the pad is up, as the library's is.
  useReanimatedKeyboardAnimation: () => ({
    height: { value: -keyboard.state.height },
    progress: { value: keyboard.state.isVisible ? 1 : 0 },
  }),
  useKeyboardHandler: () => undefined,
  KeyboardController: {
    isVisible: () => keyboard.state.isVisible,
    dismiss: () => {
      keyboard.dismissed += 1;
      return Promise.resolve();
    },
  },
}));

// A context's value is the default unless a test sets it: the rig has no
// provider, and a component under test reads what the test says a provider gave.
const contextValues = new Map<object, unknown>();

/** Sets what a context gives the components rendered after it. */
export function provide(context: object, value: unknown): void {
  contextValues.set(context, value);
}

const withContext = (await import(resolved("react"))) as Record<
  string,
  unknown
> & { default: Record<string, unknown> };
const useContext = (context: object) =>
  contextValues.has(context)
    ? contextValues.get(context)
    : (context as { _currentValue: unknown })._currentValue;
// A reducer is a state with a function that makes the next one, and a layout effect runs with the other effects.
const useState = withContext.useState as <T>(
  initial: T,
) => readonly [T, (next: (previous: T) => T) => void];
const useReducer = <State, Action>(
  reducer: (state: State, action: Action) => State,
  initial: State,
) => {
  const [state, set] = useState(initial);
  return [
    state,
    (action: Action) => set((previous: State) => reducer(previous, action)),
  ] as const;
};
// An external store is read as it stands: the rig draws again when a test says so.
const useSyncExternalStore = (
  _subscribe: unknown,
  getSnapshot: () => unknown,
) => getSnapshot();
const added = {
  useContext,
  useReducer,
  useSyncExternalStore,
  useLayoutEffect: withContext.useEffect,
};
await mock.module(resolved("react"), () => ({
  ...withContext,
  default: { ...withContext.default, ...added },
  ...added,
}));
