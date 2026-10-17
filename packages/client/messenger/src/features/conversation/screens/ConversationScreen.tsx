import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback } from "react";
import { KeyboardAvoidingView, ScrollView, View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLocalStores } from "../../../db/stores";
import { useLinkedAccounts } from "../../connections/api";
import { useGroupView } from "../../groups/hooks/useGroupView";
import { useMediaImage, type MediaImage } from "../../media/api";
import { useNotificationFocus } from "../../push/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { Conversation } from "../components/Conversation";
import {
  ConversationHeader,
  type ChatTitle,
} from "../components/ConversationHeader";
import { chatSearchRoute, chatSettingsRoute } from "../routes";

function status(
  target: r<ConversationTarget> | null,
  opening: boolean,
  draftsFailed: boolean,
): string {
  if (target === null)
    return opening ? "Opening connections…" : "This chat is not on this phone.";
  if (target.unlisted) return "Open this chat from Chats.";
  return draftsFailed
    ? "Drafts could not be opened on this device."
    : "Opening chat…";
}

/** The bar's title: the chat's name and network, and its avatar's photo. */
function titleOf(target: r<ConversationTarget>, image: MediaImage): ChatTitle {
  return {
    title: target.title,
    network: target.connection.network,
    memberCount: target.memberCount,
    seed: target.chatKey,
    image,
  };
}

/** The native bar's title view and Search button, once the chat is known. */
function Header(props: r<{ target: ConversationTarget | null }>) {
  const router = useRouter();
  const { target } = props;
  const image = useMediaImage(
    target?.connection ?? null,
    target?.avatar ?? null,
  );
  const chatKey = target?.chatKey;
  const network = target?.connection.network;
  // Stable, so the bar is told about its title only when the chat changes.
  const onOpenSettings = useCallback(() => {
    if (chatKey !== undefined && network !== undefined)
      router.push(chatSettingsRoute({ chatKey, network }));
  }, [router, chatKey, network]);
  const onSearch = useCallback(() => {
    if (chatKey !== undefined && network !== undefined)
      router.push(chatSearchRoute({ chatKey, network }));
  }, [router, chatKey, network]);
  return (
    <ConversationHeader
      chat={target === null ? null : titleOf(target, image)}
      onOpenSettings={onOpenSettings}
      onSearch={onSearch}
    />
  );
}

/**
 * One chat's timeline and composer, opened from the chat list or a search.
 * The bar is the system's (iOS 26 draws it over the timeline, Android's top
 * app bar takes its own row); its route declares it, and the header here adds
 * the chat's title view and Search.
 */
export function ConversationScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const theme = useTheme();
  const linked = useLinkedAccounts();
  const stores = useLocalStores();
  const target = useConversationTarget(params, linked.accounts);
  const chat = target?.chat ?? null;
  // This chat gets no notification while it is on screen (M4b).
  useNotificationFocus(target?.chatKey ?? null);
  // A paid group's view binds suggestions and the wand to that group.
  const view = useGroupView();
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.page }}>
      <Header target={target} />
      {/* The composer stays above the keyboard: the view pads its bottom by the
          keyboard's overlap. Android draws edge to edge, so there too the window
          keeps its size. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {target === null || chat === null || stores.data === undefined ? (
          // A scroll view, so the system starts the text below the bar.
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: theme.space.xl }}
          >
            <Text role="body" color="labelSecondary">
              {status(
                target,
                linked.status === "Opening connections",
                stores.isError,
              )}
            </Text>
          </ScrollView>
        ) : (
          <Conversation
            account={chat.account}
            chat={chat.ref}
            chatKey={target.chatKey}
            drafts={stores.data.drafts}
            groupId={view.kind === "paid" ? view.groupId : null}
            group={target.group}
          />
        )}
      </KeyboardAvoidingView>
    </View>
  );
}
