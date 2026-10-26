import { Stack as Router } from "expo-router";
import type { ReactElement } from "react";
import type { IconName } from "../icons";
import type { MenuItem } from "../primitives/vocabulary";
import {
  barSymbolButton,
  barTextButton,
  useBarSymbols,
} from "./native/barButtons";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { barAvatarButton, type BarPerson } from "./barAvatar";
import { useBarTitle } from "./barTitle";
import { androidLeadingGlyph } from "./native/barLeading";
import { AndroidBarMenu, iosMenuChildren } from "./native/barMenu";

/**
 * A bar button: a person's avatar, a glyph when it has an icon (the label is
 * then what a screen reader says), else its words.
 */
type BarAction = {
  label: string;
  icon?: IconName;
  /** The person's own avatar in the glyph's place: the signed-in person's, which opens Settings. */
  avatar?: BarPerson;
  onPress: () => void;
  disabled?: boolean;
  /** The bar's one primary action (Done, Save; ui.md 6.4): drawn prominent. At most one, on the trailing side. */
  emphasis?: "primary";
};

type BarMenu = {
  /** What a screen reader says for the menu's button: "More options". */
  accessibilityLabel: string;
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
};

/**
 * The bar's actions. The leading side is an action or the close preset (an
 * X that dismisses a sheet or a flow; ui.md 6.4: never a "Cancel" word),
 * never both. Back is the system's and is not set here: on a page with a
 * large title it is the chevron alone (§0 R-8), which the large title's
 * route options carry (`LARGE_TITLE_BACK`).
 */
export type BarActionsOptions = (
  | { leading?: BarAction; close?: never }
  | { close: () => void; leading?: never }
) & {
  trailing?: readonly BarAction[];
  menu?: BarMenu;
  /**
   * A view in the bar's title place, in place of the route's title: a kit
   * component (the conversation's chat title). A page with a `ScreenHeader`
   * sets its title there instead.
   */
  title?: ReactElement;
};

/** The glyphs the bar draws: Android draws each to an image first. */
function symbolsOf(options: r<BarActionsOptions>): IconName[] {
  const actions = [
    ...(options.leading === undefined ? [] : [options.leading]),
    ...(options.trailing ?? []),
  ];
  return [
    ...(options.close === undefined ? [] : ["close" as const]),
    ...(options.menu === undefined ? [] : ["kebab" as const, "check" as const]),
    ...actions.flatMap((action: r<BarAction>) =>
      action.icon === undefined ? [] : [action.icon],
    ),
    ...(options.menu?.items ?? []).flatMap((item: r<MenuItem>) =>
      item.icon === undefined ? [] : [item.icon],
    ),
  ];
}

type Symbols = ReturnType<typeof useBarSymbols>;

/** One action as a bar button: its glyph, or its words. */
function actionButton(
  theme: r<Theme>,
  action: r<BarAction>,
  symbols: Symbols,
): ReactElement | null {
  if (action.avatar !== undefined)
    return barAvatarButton(theme, {
      label: action.label,
      person: action.avatar,
      onPress: action.onPress,
    });
  if (action.icon === undefined)
    return barTextButton(theme, {
      label: action.label,
      onPress: action.onPress,
      ...(action.disabled === undefined ? {} : { disabled: action.disabled }),
      ...(action.emphasis === "primary" ? { prominent: true } : {}),
    });
  return barSymbolButton(
    theme.platform,
    { ...action, icon: action.icon },
    symbols(action.icon),
  );
}

/**
 * The trailing buttons in order. On iOS a word and a glyph side by side are
 * kept apart by a fixed space, so the system does not group them into one
 * capsule (ui.md 6.4).
 */
function trailingButtons(
  theme: r<Theme>,
  trailing: readonly r<BarAction>[],
  symbols: Symbols,
): (ReactElement | null)[] {
  return trailing.flatMap((action: r<BarAction>, index: number) => {
    const before = trailing[index - 1];
    const apart =
      theme.platform === "ios" &&
      before !== undefined &&
      (before.icon === undefined) !== (action.icon === undefined);
    const button = actionButton(theme, action, symbols);
    return apart
      ? [
          <Router.Toolbar.Spacer
            key={`apart-${action.label}`}
            width={theme.spacing[2]}
          />,
          button,
        ]
      : [button];
  });
}

/** The leading button: the close preset's X, or the screen's own action. On Android a glyph sits where the system back's does. */
function leadingButton(
  theme: r<Theme>,
  options: r<BarActionsOptions>,
  symbols: Symbols,
): ReactElement | null {
  const action: r<BarAction> | undefined =
    options.close === undefined
      ? options.leading
      : { label: "Close", icon: "close", onPress: options.close };
  if (action === undefined) return null;
  if (
    theme.platform === "android" &&
    action.icon !== undefined &&
    action.avatar === undefined
  )
    return androidLeadingGlyph(
      theme,
      action,
      symbols(action.icon),
      symbols.size,
    );
  return actionButton(theme, action, symbols);
}

/** The overflow menu: the system menu on iOS, its items its direct children; M3 Expressive's menu on Android. */
function menuButton(
  theme: r<Theme>,
  menu: r<BarMenu>,
  symbols: Symbols,
): ReactElement | null {
  if (theme.platform === "android")
    return <AndroidBarMenu key="menu" menu={menu} symbols={symbols} />;
  return (
    <Router.Toolbar.Menu
      key="menu"
      icon="ellipsis"
      accessibilityLabel={menu.accessibilityLabel}
    >
      {iosMenuChildren(menu.items, menu.onSelect)}
    </Router.Toolbar.Menu>
  );
}

/**
 * The screen's bar buttons, as one element the screen renders anywhere in
 * its tree: the leading action or close preset, the trailing actions and the
 * overflow menu, with the system's glass grouping on iOS and M3's top app
 * bar actions on Android. iOS reads a toolbar's items from its children's
 * own props, so every button and menu item is a direct child, never a
 * component that renders one.
 */
export function useBarActions(options: r<BarActionsOptions>): ReactElement {
  const theme = useTheme();
  const symbols = useBarSymbols(symbolsOf(options));
  const title = useBarTitle(options.title);
  const start = leadingButton(theme, options, symbols);
  const { menu } = options;
  return (
    <>
      {title}
      {start === null ? null : (
        <Router.Toolbar placement="left">{start}</Router.Toolbar>
      )}
      <Router.Toolbar placement="right">
        {trailingButtons(theme, options.trailing ?? [], symbols)}
        {menu === undefined ? null : menuButton(theme, menu, symbols)}
      </Router.Toolbar>
    </>
  );
}
