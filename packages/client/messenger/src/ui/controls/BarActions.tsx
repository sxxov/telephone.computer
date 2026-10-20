import { Stack as Router } from "expo-router";
import type { ReactElement } from "react";
import { OverflowMenu } from "../components/OverflowMenu";
import type { IconName } from "../icons";
import { barTextButton, useBarButton } from "../shell/BarButton";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import type { MenuItem } from "../primitives/vocabulary";

/** A bar button: a glyph when it has an icon (the label is then what a screen reader says), else its words. */
type BarAction = {
  label: string;
  icon?: IconName;
  onPress: () => void;
  disabled?: boolean;
};

type BarMenu = {
  /** What a screen reader says for the menu's button: "More options". */
  accessibilityLabel: string;
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
};

/**
 * The bar's actions. The leading side is an action or the close preset (an
 * X that dismisses a sheet or a flow), never both; back is the system's, by
 * the back rule (§0 R-8), and is not set here.
 */
export type BarActionsOptions = (
  | { leading?: BarAction; close?: never }
  | { close: () => void; leading?: never }
) & {
  trailing?: readonly BarAction[];
  menu?: BarMenu;
};

/**
 * The screen's bar buttons, as one element the screen renders anywhere in
 * its tree. Stub: trailing actions as words and the menu's text items; UL-11
 * draws their glyphs and the menu's icons and destructive items, and puts the
 * menu where the iOS toolbar reads it.
 */
export function useBarActions(options: r<BarActionsOptions>): ReactElement {
  const theme = useTheme();
  const close = useBarButton({
    label: "Close",
    icon: "close",
    onPress: options.close ?? (() => undefined),
  });
  const kebab = useNativeSymbol("kebab", BAR_SYMBOL_SIZE, "foreground");
  const { leading, trailing = [], menu } = options;
  const start =
    options.close === undefined
      ? leading === undefined
        ? null
        : barTextButton(theme, leading)
      : close;
  return (
    <>
      {start === null ? null : (
        <Router.Toolbar placement="left">{start}</Router.Toolbar>
      )}
      <Router.Toolbar placement="right">
        {trailing.map((action: r<BarAction>) => barTextButton(theme, action))}
        {menu === undefined ? null : theme.platform === "android" ? (
          <OverflowMenu
            inBar
            label={menu.accessibilityLabel}
            items={menu.items}
            onSelect={menu.onSelect}
          />
        ) : kebab.ios === null ? null : (
          <Router.Toolbar.Menu
            icon={kebab.ios}
            accessibilityLabel={menu.accessibilityLabel}
          >
            {menu.items.map((item: r<MenuItem>) => (
              <Router.Toolbar.MenuAction
                key={item.key}
                onPress={() => menu.onSelect(item.key)}
              >
                {item.label}
              </Router.Toolbar.MenuAction>
            ))}
          </Router.Toolbar.Menu>
        )}
      </Router.Toolbar>
    </>
  );
}
