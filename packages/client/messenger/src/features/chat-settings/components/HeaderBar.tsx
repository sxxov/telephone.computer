import { Stack } from "expo-router";
import { ICONS } from "../../../ui/icons";
import {
  actionsOf,
  type Action,
  type HeaderActionsProps,
} from "./HeaderActions";

/**
 * The chat's actions on iOS: Search this chat and Open in app as the system's
 * bar buttons at the trailing side of the navigation bar, which the system
 * draws in its own glass and groups into one capsule (ui.md 6.4), instead of
 * glass circles in the content (6.2). Open in app waits while the source app
 * opens. The buttons are written here rather than through `useBarButton` for
 * that disabled state; iOS reads them from the toolbar's own children.
 */
export function HeaderBar(props: r<HeaderActionsProps>) {
  return (
    <Stack.Toolbar placement="right">
      {actionsOf(props).map((action: r<Action>) => (
        <Stack.Toolbar.Button
          key={action.label}
          icon={ICONS[action.icon].ios}
          accessibilityLabel={action.accessibilityLabel ?? action.label}
          disabled={action.disabled === true}
          onPress={action.onPress}
        />
      ))}
    </Stack.Toolbar>
  );
}
