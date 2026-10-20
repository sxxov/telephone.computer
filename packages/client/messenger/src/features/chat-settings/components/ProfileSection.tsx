import { useRouter } from "expo-router";
import { View } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ConversationTarget } from "../../conversation/api";
import { chatSearchRoute } from "../../conversation/routes";
import { networkLabel } from "../../../lib/network";
import { useMediaImage } from "../../media/api";
import { useAnnounce } from "../announce";
import { useOpenSourceApp } from "../api";
import { openFailureText, openStatusText } from "../open-app";
import { HeaderActions, type HeaderActionsProps } from "./HeaderActions";
import { HeaderBlock } from "./HeaderBlock";
import { ProfileHeader } from "./ProfileHeader";

/**
 * The chat's actions, Search and Open in app, wherever the platform draws
 * them (the form on Android, the bar on iOS). A failure to open the source app
 * is announced to a screen reader.
 */
export function useHeaderActions(
  target: r<ConversationTarget>,
): HeaderActionsProps {
  const router = useRouter();
  const chat = { chatKey: target.chatKey, network: target.connection.network };
  const open = useOpenSourceApp(chat.network);
  const state = { status: open.status, data: open.data };
  useAnnounce(openFailureText(chat.network, state));
  return {
    onSearch: () => router.push(chatSearchRoute(chat)),
    openApp: {
      appName: networkLabel(chat.network),
      busy: open.isPending,
      onOpen: () => open.mutate(),
    },
    status: openStatusText(chat.network, state),
  };
}

/**
 * The top of the settings, under the bar: the chat's avatar, name and source
 * app, and on Android Search and Open in app, natively. It is the first rows
 * of the form and scrolls with it.
 */
export function ProfileSection(
  props: r<{ target: ConversationTarget; actions: HeaderActionsProps }>,
) {
  const theme = useTheme();
  const { target } = props;
  const image = useMediaImage(target.connection, target.avatar);
  return (
    <HeaderBlock actions={<HeaderActions {...props.actions} />}>
      <View style={{ paddingTop: theme.space.lg }}>
        <ProfileHeader
          title={target.title}
          network={target.connection.network}
          seed={target.chatKey}
          image={image}
          memberCount={target.memberCount}
          group={target.group}
        />
      </View>
    </HeaderBlock>
  );
}
