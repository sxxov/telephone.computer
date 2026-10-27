import type { ImageSourcePropType } from "react-native";
import type { NativeMenuItem } from "../../../../modules/material-expressive";
import { symbolFile } from "../../controls/look";
import type { IconName } from "../../icons";
import type { MenuItem } from "../../primitives/vocabulary";

/** A run of neighbouring items: one group's, or one item with no group. */
export type MenuRun = { group: string | undefined; items: r<MenuItem>[] };

/**
 * Neighbouring items of one group, together; an item with no group stands
 * alone. Every menu the kit draws (Menu, the bar's menu, the context menu)
 * groups its items this way.
 */
export function menuRuns(items: readonly r<MenuItem>[]): MenuRun[] {
  const runs: MenuRun[] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (
      last !== undefined &&
      item.group !== undefined &&
      last.group === item.group
    )
      last.items.push(item);
    else runs.push({ group: item.group, items: [item] });
  }
  return runs;
}

/** The glyph files a Material menu draws, by name: null until drawn. */
export type MenuSymbols = (name: IconName) => ImageSourcePropType | null;

/**
 * Whether any item of a menu leads with something: a glyph, or a check (the
 * picked item of a menu that picks one, or an item that says whether it is
 * picked). Then every item keeps that leading slot, so the labels of the whole
 * menu stand on one edge (AD1-22).
 */
export function menuLeads(
  items: readonly r<MenuItem>[],
  choice: boolean,
): boolean {
  return (
    choice ||
    items.some(
      (item: r<MenuItem>) =>
        item.icon !== undefined || item.selected !== undefined,
    )
  );
}

/**
 * An item as the Material module's menu takes it: its glyph's file, its
 * check when the menu picks one (`choice`) or the item says it is picked,
 * red when it loses something, dimmed when it takes no choice, and its group.
 * In a menu where any item leads with a glyph or a check (`leads`, from
 * `menuLeads`), an item without one keeps a glyph's room, so every label lines
 * up with the others' (ui.md 1.10, Menus).
 */
export function nativeMenuItem(
  item: r<MenuItem>,
  symbols: MenuSymbols,
  choice: boolean,
  leads: boolean = choice,
): NativeMenuItem {
  const glyph = item.icon === undefined ? "" : symbolFile(symbols(item.icon));
  const checked = choice ? item.selected === true : item.selected;
  return {
    key: item.key,
    label: item.label,
    ...(glyph === "" ? {} : { icon: glyph }),
    ...(glyph === "" && leads ? { keepsRoom: true } : {}),
    ...(checked === undefined ? {} : { checked }),
    ...(item.tone === "destructive" ? { destructive: true } : {}),
    ...(item.disabled === true ? { disabled: true } : {}),
    ...(item.group === undefined ? {} : { group: item.group }),
  };
}

/** The glyphs a menu's items need drawn on Android: theirs, and the check. */
export function menuGlyphs(items: readonly r<MenuItem>[]): IconName[] {
  return [
    "check",
    ...items.flatMap((item: r<MenuItem>) =>
      item.icon === undefined ? [] : [item.icon],
    ),
  ];
}

/** A menu as its renderers draw it, resolved once by the facade (`Menu`). */
export type MenuSpec = {
  /** The trigger's glyph; a trigger with words may have none. */
  icon: IconName | undefined;
  /** The trigger's words, for a trigger that shows them. */
  label: string | undefined;
  /** What a screen reader says for the trigger, with the picked item's label in a menu that picks one. */
  accessibilityLabel: string;
  items: readonly MenuItem[];
  /** The items are choices, one of them picked. */
  choice: boolean;
  onSelect: (key: string) => void;
};

/** What a menu is opened by and offers (`MenuProps` without its placement). */
type MenuOf = {
  trigger:
    | { kind: "icon"; icon: IconName; accessibilityLabel: string }
    | {
        kind: "button";
        label: string;
        icon?: IconName;
        accessibilityLabel?: string;
      };
  items: readonly MenuItem[];
  selection?: "none" | "single";
  onSelect: (key: string) => void;
};

/** What a screen reader says for the trigger: its name, and the picked choice's label. */
function spokenOf(menu: r<MenuOf>): string {
  const { trigger } = menu;
  const name =
    trigger.kind === "icon"
      ? trigger.accessibilityLabel
      : (trigger.accessibilityLabel ?? trigger.label);
  if (menu.selection !== "single") return name;
  const picked = menu.items.find((item: r<MenuItem>) => item.selected);
  return picked === undefined ? name : `${name}, ${picked.label}`;
}

/** A menu's props resolved once for its renderers. */
export function menuSpec(menu: r<MenuOf>): MenuSpec {
  const { trigger } = menu;
  return {
    icon: trigger.icon,
    label: trigger.kind === "button" ? trigger.label : undefined,
    accessibilityLabel: spokenOf(menu),
    items: menu.items,
    choice: menu.selection === "single",
    onSelect: menu.onSelect,
  };
}
