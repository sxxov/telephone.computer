import type { SourceNetwork } from "@common/contracts/source";
import { Pressable, View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { NetworkBadge } from "../../../ui/components/NetworkBadge";
import { Text } from "../../../ui/components/Text";
import { ScreenHeader } from "../../../ui/shell/ScreenHeader";
import { HIT_TARGET } from "../../../ui/theme/scale";
import { useTheme } from "../../../ui/theme/useTheme";
import { networkLabel } from "../../chats/format";
import type { MediaImage } from "../../media/api";

/** The chat avatar above the title capsule is 36 pt; the capsule is 28 pt high. */
const TITLE_AVATAR = 36;
const CAPSULE_HEIGHT = 28;
const CAPSULE_GAP = 4;
/** How much taller than the 44 pt buttons the title is, on iOS: the content starts this far lower. */
export const TITLE_EXTRA =
  TITLE_AVATAR + CAPSULE_GAP + CAPSULE_HEIGHT - HIT_TARGET;
/** The fade under the floating controls reaches below the capsule. */
const FADE = 82;

export type ChatTitle = {
  title: string;
  network: SourceNetwork;
  /** A group's people, from the chat's list row; null for a direct chat and until known. */
  memberCount: number | null;
  /** The chat avatar's photo, read from the source; drawn over its initials once ready. */
  image: MediaImage;
  seed: string;
};

export type ConversationHeaderProps = {
  /** Null while the chat is not known: only the back button shows. */
  chat: ChatTitle | null;
  onBack: () => void;
  onOpenSettings: () => void;
  onSearch: () => void;
};

function membersText(count: number | null): string | null {
  if (count === null) return null;
  return `${String(count)} ${count === 1 ? "member" : "members"}`;
}

/** What a screen reader says for the title: the chat, its size, and what it opens. */
function titleLabel(chat: r<ChatTitle>): string {
  return [chat.title, membersText(chat.memberCount)]
    .filter((part: string | null) => part !== null)
    .join(", ")
    .concat(". Open chat settings");
}

function ChatAvatar(props: r<{ chat: ChatTitle }>) {
  return (
    <Avatar
      name={props.chat.title}
      seed={props.chat.seed}
      size={TITLE_AVATAR}
      image={props.chat.image}
    />
  );
}

/** iOS: the avatar above a glass capsule with the name, the network badge and the member count. */
function IosTitle(props: r<{ chat: ChatTitle; onPress: () => void }>) {
  const theme = useTheme();
  const { chat } = props;
  const members = membersText(chat.memberCount);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={titleLabel(chat)}
      onPress={props.onPress}
      style={{ alignItems: "center", gap: CAPSULE_GAP }}
    >
      <ChatAvatar chat={chat} />
      <GlassSurface radius={CAPSULE_HEIGHT / 2}>
        <View
          style={{
            height: CAPSULE_HEIGHT,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: theme.space.md,
          }}
        >
          <View style={{ flexShrink: 1 }}>
            <Text role="callout" strong numberOfLines={1}>
              {chat.title}
            </Text>
          </View>
          <NetworkBadge network={chat.network} ring="surfaceFloating" />
          {members !== null && (
            <Text role="caption" color="labelSecondary" numberOfLines={1}>
              {members}
            </Text>
          )}
        </View>
      </GlassSurface>
    </Pressable>
  );
}

/** Android: the app bar's title row, with the avatar, the name, and the network and member count under it. */
function AndroidTitle(props: r<{ chat: ChatTitle; onPress: () => void }>) {
  const theme = useTheme();
  const { chat } = props;
  const detail = [networkLabel(chat.network), membersText(chat.memberCount)]
    .filter((part: string | null) => part !== null)
    .join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={titleLabel(chat)}
      onPress={props.onPress}
      style={{
        minHeight: HIT_TARGET,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.md,
      }}
    >
      <ChatAvatar chat={chat} />
      <View style={{ flexShrink: 1 }}>
        <Text role="headline" numberOfLines={1}>
          {chat.title}
        </Text>
        <Text role="caption" color="labelSecondary" numberOfLines={1}>
          {detail}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * The conversation's header: a glass back button, the chat's avatar above a
 * title capsule that opens chat settings, and a search button for this chat
 * (iOS); a Material top app bar with the same controls on Android. There is
 * no menu button.
 */
export function ConversationHeader(props: r<ConversationHeaderProps>) {
  const theme = useTheme();
  const { chat } = props;
  const Title = theme.platform === "ios" ? IosTitle : AndroidTitle;
  return (
    <ScreenHeader
      fade={FADE}
      leading={{ label: "Back to chats", icon: "back", onPress: props.onBack }}
      {...(chat === null
        ? {}
        : {
            center: <Title chat={chat} onPress={props.onOpenSettings} />,
            trailing: [
              {
                label: "Search this chat",
                icon: "search",
                onPress: props.onSearch,
              },
            ],
          })}
    />
  );
}
