import type { TimelineEvent } from "@common/contracts/native/read-model";
import { useQuery } from "@tanstack/react-query";
import { FlashList } from "@shopify/flash-list";
import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useReadModel } from "../../../native/context";
import { profilesQuery } from "../../../native/queries";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { dayLabel, messageText } from "../../chats/format";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { profilesBySender, senderLabel } from "../../conversation/senders";
import { useStarred } from "../api";
import { starredEvents, starredSenders } from "../starred";

function StarredRow(
  props: r<{ event: TimelineEvent; name: string | null; now: number }>,
) {
  const theme = useTheme();
  const { event } = props;
  const day = dayLabel(event.sentAt, props.now);
  return (
    <View
      accessible
      accessibilityLabel={[props.name, messageText(event), day]
        .filter((part) => part !== null)
        .join(", ")}
      style={{
        paddingVertical: theme.space.md,
        paddingHorizontal: theme.space.lg,
      }}
    >
      {props.name !== null && (
        <Text role="caption" color="labelSecondary" numberOfLines={1}>
          {props.name}
        </Text>
      )}
      <Text role="body" numberOfLines={4}>
        {messageText(event)}
      </Text>
      <Text role="caption" color="labelTertiary">
        {day}
      </Text>
    </View>
  );
}

function Status(props: r<{ text: string }>) {
  const theme = useTheme();
  return (
    <View style={{ padding: theme.space.xl }}>
      <Text role="body" color="labelSecondary" center>
        {props.text}
      </Text>
    </View>
  );
}

function Starred(props: r<{ target: ConversationTarget }>) {
  const readModel = useReadModel();
  const { target } = props;
  const starred = useStarred(target);
  const events = starredEvents(starred.data?.pages ?? []);
  const ownId = target.chat?.account.accountId ?? "";
  const senders = starredSenders(events, ownId);
  const profiles = useQuery({
    ...profilesQuery(readModel, target.connection, senders),
    enabled: senders.length > 0,
  });
  const names = profilesBySender(profiles.data ?? []);
  if (starred.isPending) return <Status text="Reading…" />;
  if (starred.isError && events.length === 0)
    return <Status text="Couldn't read this chat's starred messages." />;
  if (events.length === 0) return <Status text="No starred messages yet." />;
  const now = Date.now();
  return (
    <FlashList
      data={events}
      keyExtractor={(event) => `${event.messageId}:${event.partId}`}
      renderItem={({ item }) => (
        <StarredRow
          event={item}
          now={now}
          name={
            target.group === true
              ? item.senderId === ownId
                ? "You"
                : senderLabel(item.senderId, names.get(item.senderId)).text
              : null
          }
        />
      )}
      onEndReached={() => {
        if (starred.hasNextPage && !starred.isFetching)
          void starred.fetchNextPage();
      }}
      onEndReachedThreshold={1}
    />
  );
}

/**
 * A chat's starred messages (`/chat-starred/[chatKey]`, M14), newest first,
 * under the platform's own header. Stars the chat app set before this phone
 * linked appear once it syncs them.
 */
export function StarredScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Starred Messages" }} />
      {target === null || target.chat === null ? (
        <Status text="This chat is not on this phone." />
      ) : (
        <Starred target={target} />
      )}
    </SafeAreaView>
  );
}
