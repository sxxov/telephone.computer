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
// named for the platform it is from ("SwiftHost", "BottomSheet"), with the
// parts of a compound control as `BottomSheet.Anchor` and the like, so a test
// sees which control a component chose and what it was given.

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
  ContextMenu: compound("ContextMenu", ["Trigger", "Preview", "Items"]),
  Popover: compound("Popover", ["Trigger", "Content"]),
  RNHostView: host("RNHostView"),
  Section: host("Section"),
  Menu: host("SwiftMenu"),
  Form: host("Form"),
  LabeledContent: host("LabeledContent"),
  GlassEffectContainer: host("GlassEffectContainer"),
  BottomSheet: host("BottomSheet"),
  Group: host("Group"),
}));
await mock.module(resolved("@expo/ui/swift-ui/modifiers"), () => ({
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
  multilineTextAlignment: modifier("multilineTextAlignment", "alignment"),
  onTapGesture: (handler: () => void) => ({
    $type: "onTapGesture",
    eventListener: handler,
  }),
  padding: modifier("padding"),
  pickerStyle: modifier("pickerStyle", "style"),
  presentationBackgroundInteraction: modifier(
    "presentationBackgroundInteraction",
    "interaction",
  ),
  // The detents and the selection the sheet rests at: the change callback is the one the app gave.
  presentationDetents: (
    detents: unknown,
    options?: r<{ selection?: unknown; onSelectionChange?: unknown }>,
  ) => ({
    $type: "presentationDetents",
    detents,
    selection: options?.selection,
    onSelectionChange: options?.onSelectionChange,
  }),
  presentationDragIndicator: modifier(
    "presentationDragIndicator",
    "visibility",
  ),
  progressViewStyle: modifier("progressViewStyle", "style"),
  shapes: { rectangle: () => ({ shape: "rectangle" }) },
  tag: modifier("tag", "tag"),
  tint: modifier("tint", "tint"),
  lineLimit: modifier("lineLimit", "limit"),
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
  LazyColumn: host("LazyColumn"),
  ListItem: compound("ListItem", [
    "HeadlineContent",
    "TrailingContent",
    "SupportingContent",
  ]),
  ModalBottomSheet: host("ModalBottomSheet"),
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
  padding: (start: number, top: number, end: number, bottom: number) => ({
    $type: "padding",
    start,
    top,
    end,
    bottom,
  }),
  semantics: modifier("semantics"),
  Shapes: { Circle: { type: "circle" } },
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
  KeyboardController: {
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
const added = {
  useContext,
  useReducer,
  useLayoutEffect: withContext.useEffect,
};
await mock.module(resolved("react"), () => ({
  ...withContext,
  default: { ...withContext.default, ...added },
  ...added,
}));
