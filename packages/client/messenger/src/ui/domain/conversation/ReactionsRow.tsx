import { View } from "react-native";
import type { ReactionOption } from "../../overlays/native/contextMenuTypes";
import { Icon } from "../../primitives/Icon";
import { useLayout } from "../../primitives/layout";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import type { Layout } from "../../primitives/vocabulary";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";

export type ReactionsRowProps = {
  options: readonly ReactionOption[];
  /** A tap reacts with the emoji; on the picked one the feature takes the reaction back. */
  onReact: (emoji: string) => void;
  /** The last button, "+": opens the picker of every emoji (C150), where the chat's source takes any. */
  more?: { label: string; onPress: () => void };
  layout?: Layout;
};

/**
 * The reactions above the selected message on Android (ui.md 3.3), as
 * Android's messaging apps show them: a capsule of emoji, one tap reacts, and
 * the person's own shows picked on a quiet fill. On a modal tone, which lifts
 * it off the selected row with no shadow (§0 R-9). iOS has the same options
 * as the context menu's palette instead.
 */
export function ReactionsRow(props: r<ReactionsRowProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  if (props.options.length === 0) return null;
  const { modal } = theme.color.surface;
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          padding: CONVERSATION.selection.reactionsInset,
          borderRadius: theme.radius.control,
          backgroundColor: modal.raised,
        },
        placement,
      ]}
    >
      {props.options.map((option: r<ReactionOption>) => (
        <Touchable
          key={option.emoji}
          accessibilityLabel={option.accessibilityLabel}
          onPress={() => props.onReact(option.emoji)}
        >
          <View
            style={{
              minWidth: theme.size.hit,
              height: theme.size.hit,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: theme.radius.control,
              backgroundColor: option.picked === true ? modal.inset : undefined,
            }}
          >
            <Text textStyle="heading">{option.emoji}</Text>
          </View>
        </Touchable>
      ))}
      {props.more !== undefined && (
        <Touchable
          accessibilityLabel={props.more.label}
          onPress={props.more.onPress}
        >
          <View
            style={{
              minWidth: theme.size.hit,
              height: theme.size.hit,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {/* A quiet circle in the capsule's own fill, the plus in the secondary tone (iOS's capsule draws the same). */}
            <View
              style={{
                padding: theme.spacing[2],
                borderRadius: theme.radius.control,
                backgroundColor: modal.inset,
              }}
            >
              <Icon name="add" size="iconButtonSmall" tone="secondary" />
            </View>
          </View>
        </Touchable>
      )}
    </View>
  );
}
