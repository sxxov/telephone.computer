import { Stack as Router, useIsFocused } from "expo-router";
import { useEffect, type ReactElement } from "react";
import { BackHandler, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ScrollEdgeView,
  scrollEdgeAvailable,
} from "../../../modules/scroll-edge";
import { actionFade, pageFade } from "../controls/ActionArea";
import { useInsetReport } from "../controls/actionInset";
import { useBarActions } from "../controls/BarActions";
import { barTakeover } from "../controls/barTakeover";
import { iosMenuChildren } from "../controls/native/barMenu";
import { ICONS } from "../icons";
import { useSurface } from "../primitives/surfaceContext";
import { useScrolledBarTone } from "./barTone";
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

/**
 * iOS: the floor under the capsule of a list's selection mode (AD5-6). The system's bottom toolbar floats over the
 * page with no edge effect of its own in the app's pages, so a long list ran crisp under and around the glass. The
 * floor is what the bottom action has: the page's own colour from where the capsule's room begins to the screen's
 * edge, with the 24 pt fade above it, so rows dissolve into the page before they reach the capsule, inside the
 * module's scroll edge container; and it reports the fade (with the home inset, which the list's own inset counts) to
 * the list's scope. The list's own automatic inset already clears the system's toolbar, so the last row ends above the
 * capsule by the toolbar's own room and the fade is all the floor adds (AD5-6: adding the capsule's room again left a
 * gap taller than a row). The capsule is the system's, 48 pt tall, with 8 pt of the page between it and its fade.
 */
function IosFloor() {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  const report = useInsetReport();
  const page = useSurface(theme).fill;
  const fade = actionFade(theme);
  const fill = { flex: 1, backgroundColor: page } as const;
  return (
    <View
      pointerEvents="none"
      onLayout={() => report(bottom + fade)}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: bottom + theme.layout.bottomToolbar,
      }}
    >
      {pageFade({ page, height: fade, band: theme.spacing[0.5] })}
      {scrollEdgeAvailable() ? (
        <ScrollEdgeView style={fill} pointerEvents="none" />
      ) : (
        <View style={fill} />
      )}
    </View>
  );
}

/**
 * The bar's takeover and Android's Back, while this screen is the one on top: only the focused screen's bar counts
 * (`barTakeover`), so a selection bar left mounted under another screen (a page opened over a selecting list or
 * conversation) never holds the bar from the screen that ended its own selection (AD5-10), and never takes the Back
 * of the screen opened over it. Back leaves selection mode instead of the screen.
 */
function useTakesBar(onClose: () => void, focused: boolean): void {
  useEffect(() => {
    if (!focused) return undefined;
    barTakeover.enter();
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => {
      listener.remove();
      barTakeover.leave();
    };
  }, [onClose, focused]);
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
  // The bar is the selection's while it is mounted on the screen on top; the screen's title and back come back as it goes.
  const focused = useIsFocused();
  useTakesBar(props.onClose, focused);
  const page = useSurface(theme).fill;
  const scrolled = useScrolledBarTone();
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
      {/* Covered by another screen the bar sets nothing: the takeover's end already gave the screen's options back, and coming back sets these again. */}
      {focused ? (
        <>
          <Router.Screen
            options={{
              headerTitle: props.title,
              ...SELECTING,
              // Android: the bar over scrolling content takes the scrolled tone while content is under it (AD5-4).
              ...(android && props.under !== undefined
                ? {
                    headerStyle: {
                      backgroundColor: (props.under
                        ? scrolled
                        : page) as string,
                    },
                  }
                : {}),
            }}
          />
          {bar}
        </>
      ) : null}
      {android ? null : (
        <IosToolbar
          actions={props.actions}
          {...(props.menu === undefined ? {} : { menu: props.menu })}
        />
      )}
      {android || props.floor !== true ? null : <IosFloor />}
    </>
  );
}
