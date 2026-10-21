import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import {
  ContextPreviewView,
  type ContextAction,
} from "../../../modules/context-preview";
import { ICONS } from "../icons";
import type { MenuItem } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { disabledKeys } from "./native/menuItems";

export type ContextMenuProps = {
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
  /** What is long-pressed, and the preview iOS lifts. */
  children: ReactNode;
  /**
   * Android has no context menu for a message: a long press starts selection
   * mode, whose SelectionBar offers the same actions (C137). iOS shows the
   * menu instead, so this is Android's alone. `accessibilityLabel` is what
   * TalkBack says for the content it long-presses (the message).
   */
  android?: { onLongPress: () => void; accessibilityLabel: string };
};

/** An item as the system's context menu takes it: its title, SF Symbol and destructive role. */
function actionOf(item: r<MenuItem>): ContextAction {
  return {
    key: item.key,
    title: item.label,
    ...(item.icon === undefined ? {} : { systemImage: ICONS[item.icon].ios }),
    destructive: item.tone === "destructive",
  };
}

/** iOS: the system context menu over the content, lifted without a shadow (UL-07b's module, §0 R-9). */
function IosContextMenu(props: r<ContextMenuProps>) {
  const theme = useTheme();
  const disabled = disabledKeys(props.items);
  return (
    <ContextPreviewView
      actions={props.items.map((item: r<MenuItem>) => actionOf(item))}
      // The lifted preview keeps the bubble's own corners.
      cornerRadius={theme.radius.bubble}
      onActionChosen={(event) => {
        const { key } = event.nativeEvent;
        if (!disabled.has(key)) props.onSelect(key);
      }}
    >
      {/* The module lifts its first child: one view around the content. */}
      <View collapsable={false}>{props.children}</View>
    </ContextPreviewView>
  );
}

/**
 * A message's long-press menu (C132, C137). iOS: the system context menu,
 * with the content as its preview lifted without the system's shadow
 * (`modules/context-preview`, R3-25), the blur, dim and haptic the system's;
 * items carry their SF Symbol and the destructive role. Android: no menu; a
 * long press runs `android.onLongPress`, which starts the feature's
 * selection mode (its SelectionBar holds the same actions).
 *
 * The module draws one flat list: groups, picked items and disabled items
 * wait for UL-07b's batched native build (a disabled item's choice is
 * ignored meanwhile).
 */
export function ContextMenu(props: r<ContextMenuProps>) {
  const theme = useTheme();
  if (theme.platform === "ios") return <IosContextMenu {...props} />;
  const { android } = props;
  if (android === undefined) return <>{props.children}</>;
  return (
    <Pressable
      onLongPress={android.onLongPress}
      accessibilityRole="button"
      accessibilityLabel={android.accessibilityLabel}
      // TalkBack's long press (a double tap held) runs it too.
      accessibilityActions={[{ name: "longpress" }]}
      onAccessibilityAction={android.onLongPress}
    >
      {props.children}
    </Pressable>
  );
}
