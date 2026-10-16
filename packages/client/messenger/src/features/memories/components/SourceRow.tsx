import { View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import type { IconName } from "../../../ui/icons";
import { useTheme } from "../../../ui/theme/useTheme";
import { dayTimeLabel, type MemoryChat } from "../results";
import type { SourceDisplay } from "../sources";

export type SourceRowProps = {
  chat: MemoryChat;
  /** When the cited message was sent. */
  sentAt: string;
  /** The time the row is drawn at, for its date. */
  now: number;
  /** Who sent it, when this phone knows. */
  sender: string | null;
  display: SourceDisplay;
  onOpenInChat: () => void;
};

/** The line of secondary text for a message that is not shown, with its glyph. */
function absent(display: r<SourceDisplay>): {
  icon: IconName;
  text: string;
} | null {
  switch (display.kind) {
    case "checking":
      return { icon: "clock", text: "Looking on this phone…" };
    case "deleted":
      return { icon: "info", text: "Deleted from the phone" };
    case "unchecked":
      return { icon: "info", text: "Older than the messages checked here" };
    case "other":
      return {
        icon: "lock",
        text: `${display.owner}'s message — only ${display.owner} can open it`,
      };
    case "present":
      return null;
  }
}

/**
 * One message a memory cites, as a glass row: its chat, sender and time, then
 * its quote with a link to the chat when it is on this phone, or why it is
 * not shown. A shared memory's sources show no text, as only their owner
 * can open them.
 */
export function SourceRow(props: r<SourceRowProps>) {
  const theme = useTheme();
  const { chat, display } = props;
  const when = dayTimeLabel(props.sentAt, props.now);
  const who = [props.sender, when].filter(
    (part: string | null) => part !== null && part !== "",
  );
  const missing = absent(display);
  return (
    <GlassSurface radius={theme.radius.card}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: theme.space.md,
          paddingVertical: 14,
          paddingHorizontal: theme.space.lg,
        }}
      >
        <Avatar
          name={chat.title}
          size={40}
          seed={chat.chatKey ?? chat.title}
          {...(chat.network === null ? {} : { network: chat.network })}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text role="headline" numberOfLines={1}>
            {chat.title}
          </Text>
          <Text role="caption" color="labelSecondary" numberOfLines={1}>
            {who.join(" · ")}
          </Text>
          {display.kind === "present" && (
            <View style={{ marginTop: theme.space.sm }}>
              <Text role="callout" numberOfLines={1}>
                {`“${display.message.snippet}”`}
              </Text>
              <SecondaryButton
                variant="text"
                label="Open in chat"
                onPress={props.onOpenInChat}
                layout={{ alignSelf: "flex-start" }}
              />
            </View>
          )}
          {missing !== null && (
            <View
              style={{
                marginTop: theme.space.sm,
                flexDirection: "row",
                alignItems: "flex-start",
                gap: theme.space.sm - 2,
              }}
            >
              <Icon name={missing.icon} size={16} color="labelSecondary" />
              <View style={{ flex: 1 }}>
                <Text role="callout" color="labelSecondary">
                  {missing.text}
                </Text>
              </View>
            </View>
          )}
        </View>
      </View>
    </GlassSurface>
  );
}
