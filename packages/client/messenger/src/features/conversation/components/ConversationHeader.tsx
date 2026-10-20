import type { SourceNetwork } from "@common/contracts/source";
import { Stack } from "expo-router";
import { useMemo } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { countText } from "../../../lib/format";
import { Avatar } from "../../../ui/components/Avatar";
import { NetworkBadge } from "../../../ui/components/NetworkBadge";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useBarButton } from "../../../ui/shell/BarButton";
import { useTheme } from "../../../ui/theme/useTheme";
import { networkLabel } from "../../../lib/network";
import type { MediaImage } from "../../media/api";

/** The chat's avatar in the bar's title: 36 pt (ui.md 1.4), inside the bar's own height. */
const TITLE_AVATAR = 36;
/**
 * The title takes at most this share of the screen's width, so a long name
 * stops short of the back button and its label and of the Search button.
 */
const TITLE_SHARE = 0.55;

export type ChatTitle = {
  title: string;
  network: SourceNetwork;
  /** A group's people, from the chat's list row; null for a direct chat and until known. */
  memberCount: number | null;
  /** The chat is a group: on Android its avatar takes the 4-sided cookie (ui.md 1.10); unknown or a person, a circle. */
  group?: boolean | null;
  /** The chat avatar's photo, read from the source; drawn over its initials once ready. */
  image: MediaImage;
  seed: string;
};

export type ConversationHeaderProps = {
  /** Null while the chat is not known: the bar shows the route's title, and no Search button. */
  chat: ChatTitle | null;
  onOpenSettings: () => void;
  onSearch: () => void;
};

function membersText(count: number | null): string | null {
  if (count === null) return null;
  return countText(count, "member");
}

/** What a screen reader says for the title: the chat, its size, and what it opens. */
function titleLabel(chat: r<ChatTitle>): string {
  return [chat.title, membersText(chat.memberCount)]
    .filter((part: string | null) => part !== null)
    .join(", ")
    .concat(". Open chat settings");
}

/**
 * The bar's title: the chat's avatar, its name, and under the name the network
 * badge and the member count (iOS) or "WhatsApp · 6 members" (Android). It is
 * one button that opens chat settings, in the bar's own height, so the avatar
 * sits beside the name rather than above it.
 */
function ChatTitleView(props: r<{ chat: ChatTitle; onPress: () => void }>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const screen = useWindowDimensions();
  const { chat } = props;
  const members = membersText(chat.memberCount);
  const detail = ios
    ? members
    : [networkLabel(chat.network), members]
        .filter((part: string | null) => part !== null)
        .join(" · ");
  return (
    <View style={{ maxWidth: screen.width * TITLE_SHARE }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={titleLabel(chat)}
        onPress={props.onPress}
        {...pressFeedback(theme, {
          minHeight: theme.size.hit,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
        })}
      >
        <Avatar
          name={chat.title}
          seed={chat.seed}
          size={TITLE_AVATAR}
          image={chat.image}
          shape={{ role: chat.group === true ? "group" : "person" }}
          ring="background"
        />
        <View style={{ flexShrink: 1 }}>
          <Text role={ios ? "callout" : "headline"} strong numberOfLines={1}>
            {chat.title}
          </Text>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: theme.space.xs,
            }}
          >
            {ios && <NetworkBadge network={chat.network} ring="background" />}
            {detail !== null && detail !== "" && (
              <Text role="caption" color="mutedForeground" numberOfLines={1}>
                {detail}
              </Text>
            )}
          </View>
        </View>
      </Pressable>
    </View>
  );
}

/**
 * The conversation's native bar (ui.md 3.2): the system back button, the
 * chat's title view that opens chat settings, and Search in this chat at the
 * trailing side; there is no menu. The route declares the bar itself (its
 * "Chat" title and, on iOS, the transparent bar over the timeline); the screen
 * sets only what comes from the chat, here, so the header is set in one place.
 */
export function ConversationHeader(props: r<ConversationHeaderProps>) {
  const search = useBarButton({
    label: "Search this chat",
    icon: "search",
    onPress: props.onSearch,
  });
  const { chat, onOpenSettings } = props;
  // The bar redraws its title view only when these change.
  const options = useMemo(
    () =>
      chat === null
        ? null
        : {
            headerTitle: () => (
              <ChatTitleView chat={chat} onPress={onOpenSettings} />
            ),
          },
    [
      chat?.title,
      chat?.network,
      chat?.memberCount,
      chat?.seed,
      chat?.image.uri,
      chat?.image.attempt,
      onOpenSettings,
    ],
  );
  return (
    <>
      {options !== null && <Stack.Screen options={options} />}
      {chat !== null && (
        <Stack.Toolbar placement="right">{search}</Stack.Toolbar>
      )}
    </>
  );
}
