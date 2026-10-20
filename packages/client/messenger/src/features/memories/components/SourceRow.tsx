import { View } from "react-native";
import { formatDayTime } from "../../../lib/format";
import { Avatar } from "../../../ui/components/Avatar";
import { Icon } from "../../../ui/components/Icon";
import { Text } from "../../../ui/components/Text";
import type { IconName } from "../../../ui/icons";
import type { Theme } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";
import { FormCustom } from "../../../ui/form/FormCustom";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import type { MemoryChat } from "../results";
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
  /** The section's title: the first source says how many messages the memory cites. */
  title?: string | undefined;
  /** A caption under the section: the last source carries the note about where text stays. */
  footer?: string | undefined;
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
      return { icon: "info", text: "Could not check this phone" };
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
 * The room around content the form row does not lay out itself (C137,
 * "spacing"): Material's list item insets on Android, where the custom row has
 * none and its text met the card's edge; iOS's form row brings its own.
 *
 * @public Used here and by the Sources heading.
 */
export function customInsets(theme: r<Pick<Theme, "platform" | "space">>): {
  paddingHorizontal: number;
  paddingVertical: number;
} {
  return theme.platform === "android"
    ? { paddingHorizontal: theme.space.lg, paddingVertical: theme.space.md }
    : { paddingHorizontal: 0, paddingVertical: theme.space.xs };
}

/** Why a cited message is not shown, in the quiet colour with its glyph. */
function Absent(props: r<{ icon: IconName; text: string }>) {
  const theme = useTheme();
  return (
    <FormCustom>
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: theme.space.sm,
          ...customInsets(theme),
        }}
      >
        <Icon name={props.icon} size={16} color="mutedForeground" />
        <View style={{ flex: 1 }}>
          <Text role="callout" color="mutedForeground">
            {props.text}
          </Text>
        </View>
      </View>
    </FormCustom>
  );
}

/**
 * One message a memory cites, as a section of the Sources sheet's native form
 * (no glass): its chat, sender and time, then its one-line quote with a row
 * that opens the chat when the message is on this phone, or why it is not
 * shown. A shared memory's sources show no text, as only their owner can
 * open them.
 */
export function SourceRow(props: r<SourceRowProps>) {
  const theme = useTheme();
  const { chat, display } = props;
  const when = formatDayTime(props.sentAt, { now: props.now });
  const who = [props.sender, when].filter(
    (part: string | null) => part !== null && part !== "",
  );
  const missing = absent(display);
  return (
    <FormSection
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      <FormRow
        title={chat.title}
        subtitle={who.join(" · ")}
        leading={
          <Avatar
            name={chat.title}
            size={40}
            seed={chat.chatKey ?? chat.title}
            {...(chat.network === null ? {} : { network: chat.network })}
          />
        }
      />
      {display.kind === "present" && (
        <FormCustom>
          <View style={customInsets(theme)}>
            <Text role="callout" numberOfLines={1}>
              {`“${display.message.snippet}”`}
            </Text>
          </View>
        </FormCustom>
      )}
      {display.kind === "present" && (
        <FormRow
          tone="tint"
          title="Open in chat"
          chevron
          onPress={props.onOpenInChat}
        />
      )}
      {missing !== null && <Absent icon={missing.icon} text={missing.text} />}
    </FormSection>
  );
}
