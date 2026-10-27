import { Stack as Router } from "expo-router";
import { useEffect, type ReactElement } from "react";
import { BackHandler } from "react-native";
import { useBarActions } from "../controls/BarActions";
import { barTakeover } from "../controls/barTakeover";
import { iosMenuChildren } from "../controls/native/barMenu";
import { ICONS } from "../icons";
import { useTheme } from "../theme/useTheme";
import type {
  SelectionAction,
  SelectionBarProps,
  SelectionMenu,
} from "./selectionTypes";

export type { SelectionBarProps };

/** While a selection is on screen the stack's back and swipe give way to the bar's close. */
const SELECTING = { headerBackVisible: false, gestureEnabled: false } as const;

/**
 * iOS: the selection toolbar at the bottom, the actions together in one
 * capsule (the system groups buttons that sit next to each other, and splits
 * them where a spacer is), with one flexible space on each side, so they sit
 * in the middle of the bar and not as separate glass circles over the last
 * row (AD0-65). Each item is a direct child of the toolbar, which iOS reads
 * from its children's props.
 */
function IosToolbar(
  props: r<{ actions: readonly SelectionAction[]; menu?: SelectionMenu }>,
) {
  const theme = useTheme();
  const { menu } = props;
  const items = props.actions.map(
    (action: r<SelectionAction>): ReactElement => (
      <Router.Toolbar.Button
        key={action.key}
        icon={ICONS[action.icon].ios}
        accessibilityLabel={action.label}
        disabled={action.disabled === true}
        onPress={action.onPress}
        {...(action.tone === "destructive"
          ? { tintColor: theme.color.status.destructive }
          : {})}
      />
    ),
  );
  const more =
    menu === undefined || menu.items.length === 0
      ? []
      : [
          <Router.Toolbar.Menu
            key="menu"
            icon={ICONS.more.ios}
            accessibilityLabel={menu.accessibilityLabel}
          >
            {iosMenuChildren(menu.items, menu.onSelect)}
          </Router.Toolbar.Menu>,
        ];
  return (
    <Router.Toolbar placement="bottom">
      {[
        <Router.Toolbar.Spacer key="space-start" />,
        ...items,
        ...more,
        <Router.Toolbar.Spacer key="space-end" />,
      ]}
    </Router.Toolbar>
  );
}

/** Android's Back leaves selection mode instead of the screen. */
function useBackLeaves(onClose: () => void): void {
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => listener.remove();
  }, [onClose]);
}

/**
 * The bar of selection mode, on both platforms: the count as the bar's
 * title and the close preset (an X) that leaves selection mode. Android:
 * M3's contextual top app bar, the actions as its trailing icon buttons
 * (C137), and `menu`, when given, an overflow button after them. iOS: the
 * selection toolbar at the bottom holds the actions and the menu. Back (the
 * system's button or gesture) leaves selection mode too.
 */
export function SelectionBar(props: r<SelectionBarProps>) {
  const theme = useTheme();
  const android = theme.platform === "android";
  useBackLeaves(props.onClose);
  // The bar is the selection's while it is mounted; the screen's title and back come back as it goes.
  useEffect(() => {
    barTakeover.enter();
    return barTakeover.leave;
  }, []);
  const bar = useBarActions({
    close: props.onClose,
    ...(android
      ? {
          trailing: props.actions.map((action: r<SelectionAction>) => ({
            label: action.label,
            icon: action.icon,
            onPress: action.onPress,
            ...(action.disabled === undefined
              ? {}
              : { disabled: action.disabled }),
          })),
          ...(props.menu === undefined ? {} : { menu: props.menu }),
        }
      : {}),
  });
  return (
    <>
      <Router.Screen options={{ headerTitle: props.title, ...SELECTING }} />
      {bar}
      {android ? null : (
        <IosToolbar
          actions={props.actions}
          {...(props.menu === undefined ? {} : { menu: props.menu })}
        />
      )}
    </>
  );
}
