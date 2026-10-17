import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { ActionMenu } from "../../../ui/components/ActionMenu";
import { ActionRow } from "../../../ui/components/ActionRow";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { useTheme } from "../../../ui/theme/useTheme";
import type { IconName } from "../../../ui/icons";
import type { MenuAction, MenuPlacement, MenuPress } from "../message-menu";

export type MessageMenuViewProps = {
  press: MenuPress;
  placement: MenuPlacement;
  /** The window's width: the lifted bubble's row is as wide as the timeline's. */
  windowWidth: number;
  /** The room under the stack, past the home indicator. */
  bottomRoom: number;
  actions: readonly MenuAction[];
  /** The reactions above the pressed bubble; nothing when the chat's source takes none. */
  reactions: ReactNode;
  /** The Remember this row; null when the account cannot ask. */
  remember: ReactNode;
  /** The "Memories" group, which places itself under the actions; nothing when the message has none. */
  memories: ReactNode;
  onReply: () => void;
  onCopy: () => void;
  /** Opens the picker of the chat the message is forwarded to. */
  onForward: () => void;
  /** Opens the message's receipts. */
  onInfo: () => void;
  /** Stars the message, or takes its star back. */
  onStar: () => void;
  /** Closes the menu without choosing: a tap outside it, the escape gesture, the back button. */
  onClose: () => void;
  /** The stack's height, once it is laid out, so it can be lifted to fit. */
  onStackHeight: (height: number) => void;
};

/** The label and glyph of each action the menu draws itself; Remember this draws its own row. */
const ROWS: Record<
  Exclude<MenuAction, "remember">,
  { label: string; icon: IconName }
> = {
  reply: { label: "Reply", icon: "reply" },
  forward: { label: "Forward", icon: "forwardMessage" },
  copy: { label: "Copy", icon: "copy" },
  info: { label: "Message info", icon: "info" },
  star: { label: "Star", icon: "star" },
  unstar: { label: "Unstar", icon: "star" },
};

/** The bubble grows a little when it is lifted. */
const LIFT_SCALE = 1.04;
/** The room between the bubble and its menu. */
const BUBBLE_GAP = 12;

const FILL = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
} as const;

/** The pressed bubble, in a row as wide as the timeline's so it draws as it did there, lifted and a little larger. */
function Lifted(props: r<Pick<MessageMenuViewProps, "press" | "windowWidth">>) {
  const theme = useTheme();
  const { press } = props;
  return (
    <View
      style={{
        marginLeft: theme.space.lg,
        width: props.windowWidth - 2 * theme.space.lg,
        flexDirection: "row",
        justifyContent: press.mine ? "flex-end" : "flex-start",
        paddingLeft: press.mine ? 0 : press.indent,
        transform: [{ scale: LIFT_SCALE }],
        transformOrigin: [press.mine ? "100%" : press.indent, "100%", 0],
      }}
    >
      {press.lift()}
    </View>
  );
}

/**
 * The long-press menu (ui.md 3.3): the timeline blurred and dimmed behind the
 * pressed bubble, which stays where it was and lifts; under it the glass
 * action menu, and under that the message's memories as their own group. A tap
 * outside, the escape gesture and the back button close it without choosing.
 * Only the actions the app can carry out are listed (see `MenuAction`).
 */
export function MessageMenuView(props: r<MessageMenuViewProps>) {
  const theme = useTheme();
  const { placement } = props;
  return (
    <Modal
      transparent
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={props.onClose}
    >
      <GlassSurface tone="backdrop" radius={0} layout={FILL} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close message options"
        onPress={props.onClose}
        style={FILL}
      />
      <ScrollView
        pointerEvents="box-none"
        style={FILL}
        contentContainerStyle={{
          paddingTop: placement.top,
          paddingBottom: props.bottomRoom,
        }}
      >
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={props.onClose}
          onLayout={(event) =>
            props.onStackHeight(event.nativeEvent.layout.height)
          }
        >
          {props.reactions}
          <Lifted press={props.press} windowWidth={props.windowWidth} />
          {props.actions.length > 0 && (
            <ActionMenu
              label="Message actions"
              layout={{
                marginTop: BUBBLE_GAP,
                marginLeft: placement.menuLeft,
                width: placement.menuWidth,
              }}
            >
              {props.actions.map((action: MenuAction) =>
                action === "remember" ? (
                  props.remember
                ) : (
                  <ActionRow
                    key={action}
                    label={ROWS[action].label}
                    icon={ROWS[action].icon}
                    onPress={
                      {
                        reply: props.onReply,
                        forward: props.onForward,
                        copy: props.onCopy,
                        info: props.onInfo,
                        star: props.onStar,
                        unstar: props.onStar,
                      }[action]
                    }
                  />
                ),
              )}
            </ActionMenu>
          )}
          {props.memories}
        </View>
      </ScrollView>
    </Modal>
  );
}
