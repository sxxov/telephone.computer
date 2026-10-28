import {
  accessibilityLabelOf,
  everyNode,
  modifiersOf,
  nodes,
  text,
  type Modifier,
  type Node,
} from "./ui.support";

// What a test reads of a native form (C132): its rows as a person presses them,
// its sections' titles and footers, its progress rows and its bar buttons. Pure
// readers of a rendered tree: they mock nothing, so a test file may import
// them in any order after `ui.support`.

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
      const click = find("clickable") ?? find("selectable");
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

/**
 * Everything a screen says: its text, and what iOS keeps in a section's title
 * and footer, as the person reads it (a no-break space that ties a link's or a
 * point's last words is a plain space).
 */
export function said(tree: unknown): string {
  return [
    text(tree),
    ...nodes(tree, "Section").flatMap((section) => [
      String(section.props.title ?? ""),
      text(section.props.footer),
    ]),
  ]
    .join("\n")
    .replaceAll("\u00A0", " ");
}

/**
 * What a screen reader calls the placeholder rows a section draws while its first page is read (`PagedSection
 * skeleton`, OWN-6): the region's label, in place of a row that said "Reading ...". None when the section draws none.
 */
export function placeholderLabels(tree: unknown): string[] {
  return everyNode(tree)
    .map((node: r<Node>) => accessibilityLabelOf(node))
    .filter(
      (label: string | undefined): label is string =>
        label !== undefined && label.startsWith("Loading"),
    );
}

/**
 * The bar button with this text or label, in either side of the native bar.
 * On Android a word in the bar is an M3 text button in the toolbar's row
 * (`useBarTextButton`); it is returned with its click as `onPress`.
 */
export function barButton(tree: unknown, label: string): Node {
  const found = nodes(tree, "Stack.Toolbar.Button").find(
    (node) => text(node) === label || node.props.accessibilityLabel === label,
  );
  if (found !== undefined) return found;
  const word = nodes(nodes(tree, "Stack.Toolbar"), "TextButton").find(
    (node) => text(node) === label,
  );
  if (word === undefined) throw new Error(`No bar button ${label}`);
  return { ...word, props: { ...word.props, onPress: word.props.onClick } };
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
