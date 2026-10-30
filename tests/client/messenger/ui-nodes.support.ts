import {
  ICONS,
  type IconName,
} from "../../../packages/client/messenger/src/ui/icons";
import { BRAND_ART } from "../../../packages/client/messenger/src/ui/identity/art/brandShapes";
import type { Modifier } from "./ui-native.support";
import { inPart } from "./ui-react.support";

// What a test reads of a rendered tree: its host elements, their text and
// style, and the native controls as the buttons a person presses.

export type Node = { type: unknown; props: Record<string, unknown> };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "props" in value;
}

/** A React context, as `createContext` makes it: `<Context value>` provides it. */
type ReactContext = { $$typeof: symbol; _currentValue: unknown };

function isContext(type: unknown): type is ReactContext {
  return (
    typeof type === "object" &&
    type !== null &&
    (type as { $$typeof?: unknown }).$$typeof === Symbol.for("react.context")
  );
}

/**
 * A provider's children, rendered with its value as the context's current
 * one (what the stand-in `useContext` reads), and the value before put back.
 * The provider stays in the tree, as React keeps it, so a test can read it.
 */
function provided(
  context: wr<ReactContext>,
  props: r<Node["props"]>,
  at: string,
): unknown {
  const outer = context._currentValue;
  context._currentValue = props.value;
  try {
    return render(props.children, at);
  } finally {
    context._currentValue = outer;
  }
}

/**
 * Whether a component renders inside a Text, as React Native's text ancestor
 * context says: `render` sets it for the children of a `Text` element, and a
 * test sets it for a component it draws alone as if inside one.
 */
export const textAncestor = { _currentValue: false };

/** The children of a `Text` element, rendered as inside a text (a `LinkText` is then a span of it). */
function insideText(children: unknown, at: string): unknown {
  const outer = textAncestor._currentValue;
  textAncestor._currentValue = true;
  try {
    return render(children, at);
  } finally {
    textAncestor._currentValue = outer;
  }
}

/** A `memo` component is its function: the rig draws every component, there is no render to skip. */
function withoutMemo(type: unknown): unknown {
  const wrapped = type as { $$typeof?: symbol; type?: unknown } | null;
  return typeof wrapped === "object" &&
    wrapped !== null &&
    wrapped.$$typeof === Symbol.for("react.memo")
    ? wrapped.type
    : type;
}

/**
 * Calls function components down to host elements. `at` is where the value sits in the tree: a component's hooks keep
 * their cells by it (`inPart`), so what is drawn before a component never moves them.
 */
export function render(value: unknown, at = ""): unknown {
  if (Array.isArray(value))
    return value.map((item: unknown, index: number) =>
      render(item, `${at}.${String(index)}`),
    );
  if (!isNode(value)) return value;
  const type = withoutMemo(value.type);
  const here = `${at}/${typeof type === "function" ? type.name : String(type)}`;
  if (typeof type === "function") {
    const component = type as (props: unknown) => unknown;
    return keyed(
      render(
        inPart(here, () => component(value.props)),
        here,
      ),
      value,
    );
  }
  const node = {
    type: value.type,
    props: {
      ...value.props,
      children: isContext(value.type)
        ? provided(value.type, value.props, here)
        : value.type === "Text"
          ? insideText(value.props.children, here)
          : render(value.props.children, here),
    },
  };
  return keyed(node, value);
}

/**
 * React's key on what an element drew, kept out of the props and out of
 * comparisons as React keeps it: a new key draws a native view afresh. A
 * component's key goes to the host element it draws.
 */
function keyed(drawn: unknown, element: unknown): unknown {
  const { key } = element as { key?: unknown };
  if (key === null || key === undefined || !isNode(drawn) || "key" in drawn)
    return drawn;
  return Object.defineProperty(drawn, "key", { value: key });
}

/** The native controls a person presses: a test that presses by label finds them as it finds a `Pressable`. */
const NATIVE_BUTTONS = [
  "SwiftButton",
  "ComposeButton",
  "FilledTonalButton",
  "TextButton",
  "IconButton",
  "FilledTonalIconButton",
  "SegmentedButton",
  // The Material module's sized buttons and pill chips, and Material's chips.
  "ButtonView",
  "IconButtonView",
  "ChipView",
  "FilterChip",
  "AssistChip",
  "InputChip",
  // Material's pressable surface (the kit's entry pill) and Expressive's toggle buttons (the segmented group).
  "ComposeSurface",
  "ToggleButton",
];

/** The Material module's controls: each is named by its `description` or its `label`. */
const MODULE_VIEWS = ["ButtonView", "IconButtonView", "ChipView"];

/** What a screen reader calls a native control: its label, or its text. */
function nativeLabel(node: r<Node>): string {
  const named = modifiersOf(node).find(
    (candidate: r<Modifier>) =>
      candidate.$type === "accessibilityLabel" ||
      candidate.$type === "semantics",
  );
  const given = named?.label ?? named?.contentDescription;
  if (typeof given === "string") return given;
  // The Material module's views say their `description`.
  if (typeof node.props.description === "string") return node.props.description;
  return typeof node.props.label === "string"
    ? node.props.label
    : text(node.props.children);
}

/** What a screen reader calls an element: its label, or a native control's. */
export function accessibilityLabelOf(node: r<Node>): string | undefined {
  if (typeof node.props.accessibilityLabel === "string")
    return node.props.accessibilityLabel;
  // The Material module's views say their `description`, or their words.
  if (MODULE_VIEWS.includes(String(node.type))) {
    const { description, label } = node.props;
    if (typeof description === "string") return description;
    if (typeof label === "string") return label;
  }
  const native =
    NATIVE_BUTTONS.includes(String(node.type)) &&
    modifiersOf(node).some(
      (candidate: r<Modifier>) =>
        candidate.$type === "accessibilityLabel" ||
        candidate.$type === "semantics",
    );
  return native ? nativeLabel(node) : undefined;
}

/** The handler a native control calls when pressed, whichever prop its kind takes. */
function pressOf(node: r<Node>, click: r<Modifier> | undefined): unknown {
  return (
    node.props.onPress ??
    node.props.onClick ??
    node.props.onButtonPress ??
    node.props.onChipPress ??
    node.props.onCheckedChange ??
    click?.eventListener
  );
}

/** The press a native control takes, as the `Pressable` a screen reader would find in its place. */
function pressableOf(node: r<Node>): Node {
  const click = modifiersOf(node).find(
    (candidate: r<Modifier>) => candidate.$type === "clickable",
  );
  const disabled =
    node.props.enabled === false ||
    // The Material module's views take `disabled`.
    node.props.disabled === true ||
    // A Compose tile is pressed by its `clickable` modifier, which a disabled one leaves out.
    (node.type === "Column" && click === undefined) ||
    modifiersOf(node).some(
      (candidate: r<Modifier>) =>
        candidate.$type === "disabled" && candidate.disabled === true,
    );
  // A segment of a segmented control is a radio, as the control draws it for a screen reader.
  const segment =
    node.type === "SegmentedButton" || node.type === "ToggleButton";
  return {
    type: "Pressable",
    props: {
      accessibilityRole: segment ? "radio" : "button",
      accessibilityLabel: nativeLabel(node),
      accessibilityState: segment
        ? {
            checked:
              node.props.selected === true || node.props.checked === true,
          }
        : { disabled },
      disabled,
      onPress: pressOf(node, click),
      children: node.props.children ?? node.props.label,
      native: node,
    },
  };
}

/** The options of a native segmented picker, each as the press that chooses it. */
function optionsOf(picker: r<Node>): Node[] {
  return nodes(picker.props.children, "SwiftText").map((option: r<Node>) => ({
    type: "Pressable",
    props: {
      accessibilityRole: "radio",
      accessibilityLabel: text(option),
      accessibilityState: {
        checked:
          picker.props.selection ===
          modifiersOf(option).find(
            (candidate: r<Modifier>) => candidate.$type === "tag",
          )?.tag,
      },
      disabled: false,
      onPress: () =>
        (picker.props.onSelectionChange as (tag: unknown) => void)(
          modifiersOf(option).find(
            (candidate: r<Modifier>) => candidate.$type === "tag",
          )?.tag,
        ),
      native: option,
    },
  }));
}

/** Every host element of a type, in document order. */
export function nodes(value: unknown, type: string): Node[] {
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => nodes(item, type));
  if (!isNode(value)) return [];
  const pressing = type === "Pressable";
  const native =
    pressing &&
    (NATIVE_BUTTONS.includes(String(value.type)) ||
      (value.type === "Column" &&
        modifiersOf(value).some(
          (candidate: r<Modifier>) => candidate.$type === "semantics",
        )));
  return [
    ...(value.type === type ? [value] : []),
    ...(native ? [pressableOf(value)] : []),
    ...(pressing && value.type === "Picker" ? optionsOf(value) : []),
    ...nodes(value.props.children, type),
  ];
}

/** Every symbol drawn for an icon name, in document order. */
export function symbols(value: unknown, name: IconName): Node[] {
  return nodes(value, "SymbolView").filter(
    (node: r<Node>) => node.props.name === ICONS[name],
  );
}

/** The linked apps whose real logo is drawn (`BrandLogo`, C137), in document order, by network. */
export function logos(value: unknown): string[] {
  const firsts = Object.entries(BRAND_ART).map(
    ([network, art]) => [network, art.layers[0]?.d] as const,
  );
  return nodes(value, "Path").flatMap((node: r<Node>) =>
    firsts.filter(([, d]) => d === node.props.d).map(([network]) => network),
  );
}

/** The icon names drawn, in document order (a symbol outside the table is "?"). */
export function iconNames(value: unknown): string[] {
  const names = Object.keys(ICONS);
  // A symbol drawn in a native button (SwiftUI `Image`) counts as the one it is the SF name of.
  return everyNode(value)
    .filter(
      (node: r<Node>) =>
        node.type === "SymbolView" || node.type === "SwiftImage",
    )
    .map(
      (node: r<Node>) =>
        names.find((name: string) =>
          node.type === "SwiftImage"
            ? ICONS[name as IconName].ios === node.props.systemName
            : ICONS[name as IconName] === node.props.name,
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

/**
 * The words as drawn, with the no-break spaces the kit ties a text's last words
 * with (`Text`, `lib/tie.ts`) kept: for the tests that check what is tied.
 */
export function rawText(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(rawText).join("");
  return isNode(value) ? rawText(value.props.children) : "";
}

/** The words as a person reads them: the ties read as plain spaces. */
export function text(value: unknown): string {
  return rawText(value).replace(/\u00a0/g, " ");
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

/** The modifiers a native element was given, in order. */
export function modifiersOf(node: r<Node>): Modifier[] {
  return (node.props.modifiers ?? []) as Modifier[];
}

/** The first modifier of a type that a native element was given. */
export function modifierOf(node: r<Node>, type: string): Modifier {
  const found = modifiersOf(node).find(
    (candidate: r<Modifier>) => candidate.$type === type,
  );
  if (found === undefined) throw new Error(`No ${type} modifier`);
  return found;
}

/**
 * The native confirmations in a tree, as a screen's tests read them: each a
 * node with its `title` and whether it `visible`ly is shown (the iOS dialogs
 * are always mounted and closed; an Android one is composed only while it is
 * open), and the dialog's own parts as its children, so the text in it and
 * the buttons in it are found as in any other node.
 */
export function dialogsOf(value: unknown): Node[] {
  const swift = [
    ...nodes(value, "SwiftAlert"),
    ...nodes(value, "ConfirmationDialog"),
  ].map((node: r<Node>) => ({
    type: "Modal",
    props: {
      visible: node.props.isPresented === true,
      title: node.props.title,
      children: node.props.children,
      native: node,
    },
  }));
  const material = nodes(value, "AlertDialog").map((node: r<Node>) => ({
    type: "Modal",
    props: {
      visible: true,
      title: text(nodes(node.props.children, "ComposeText")[0]),
      children: node.props.children,
      native: node,
    },
  }));
  return [...swift, ...material];
}

/** The native confirmation with this title. */
export function dialogOf(value: unknown, title: string): Node {
  const found = dialogsOf(value).find(
    (node: r<Node>) => node.props.title === title,
  );
  if (found === undefined) throw new Error(`No dialog ${title}`);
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

/**
 * A drawn tree as a person sees it: the invisible copy of a bubble's time, which only keeps the words' room for it (a host view with no
 * touch and no opacity), is left out, so its text and its glyphs are not counted twice.
 */
export function visible(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(visible);
  if (value === null || typeof value !== "object") return value;
  const node = value as { props?: Record<string, unknown> };
  const style = node.props?.style as { opacity?: number } | undefined;
  if (node.props?.pointerEvents === "none" && style?.opacity === 0) return null;
  if (node.props === undefined) return value;
  return {
    ...node,
    props: { ...node.props, children: visible(node.props.children) },
  };
}
