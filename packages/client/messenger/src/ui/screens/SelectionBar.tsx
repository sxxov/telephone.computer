import { Stack as Router } from "expo-router";
import type { ReactElement } from "react";
import { useBarActions } from "../controls/BarActions";
import { ICONS, type IconName } from "../icons";
import type { ActionTone } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";

/** An action on what is selected; its glyph is drawn, its label is what a screen reader says. */
type SelectionAction = {
  key: string;
  label: string;
  icon: IconName;
  /**
   * `destructive` loses something (Delete): iOS's toolbar draws its glyph in
   * the destructive colour; M3's contextual bar draws every action in its
   * icon colour, as Google's apps do, and the confirmation says the rest.
   */
  tone?: ActionTone;
  onPress: () => void;
  disabled?: boolean;
};

export type SelectionBarProps = {
  /** What is selected: "3 selected". */
  title: string;
  actions: readonly SelectionAction[];
  /** Leaves selection mode. */
  onClose: () => void;
};

/** While a selection is on screen the stack's back and swipe give way to the bar's close. */
const SELECTING = { headerBackVisible: false, gestureEnabled: false } as const;

/**
 * iOS: the selection toolbar at the bottom, the actions spread across it
 * with flexible space between them, as Mail and Photos have it. Each item is
 * a direct child of the toolbar, which iOS reads from its children's props.
 */
function IosToolbar(props: r<{ actions: readonly SelectionAction[] }>) {
  const theme = useTheme();
  const items = props.actions.flatMap(
    (action: r<SelectionAction>, index: number): ReactElement[] => [
      ...(index === 0
        ? []
        : [<Router.Toolbar.Spacer key={`space-${action.key}`} />]),
      <Router.Toolbar.Button
        key={action.key}
        icon={ICONS[action.icon].ios}
        accessibilityLabel={action.label}
        disabled={action.disabled === true}
        onPress={action.onPress}
        {...(action.tone === "destructive"
          ? { tintColor: theme.color.status.destructive }
          : {})}
      />,
    ],
  );
  return <Router.Toolbar placement="bottom">{items}</Router.Toolbar>;
}

/**
 * The bar of selection mode, on both platforms: the count as the bar's
 * title and the close preset (an X) that leaves selection mode. Android:
 * M3's contextual top app bar, the actions as its trailing icon buttons
 * (C137). iOS: the selection toolbar at the bottom holds the actions.
 */
export function SelectionBar(props: r<SelectionBarProps>) {
  const theme = useTheme();
  const android = theme.platform === "android";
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
        }
      : {}),
  });
  return (
    <>
      <Router.Screen options={{ headerTitle: props.title, ...SELECTING }} />
      {bar}
      {android ? null : <IosToolbar actions={props.actions} />}
    </>
  );
}
