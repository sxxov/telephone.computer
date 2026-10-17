import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useReadModel } from "../../../native/context";
import { messageInfoQuery, profilesQuery } from "../../../native/queries";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import {
  infoRefs,
  infoSections,
  type InfoSections,
  type ReceiptRow,
} from "../message-info";
import { profilesBySender } from "../senders";

function Section(
  props: r<{ title: string; rows: readonly ReceiptRow[]; more: number }>,
) {
  const theme = useTheme();
  if (props.rows.length === 0 && props.more === 0) return null;
  return (
    <View style={{ marginTop: theme.space.xl }}>
      <View
        style={{
          paddingHorizontal: theme.space.lg,
          paddingBottom: theme.space.sm,
        }}
      >
        <Text role="caption" color="labelSecondary" header>
          {props.title}
        </Text>
      </View>
      {props.rows.map((row: r<ReceiptRow>) => (
        <View
          key={row.userId}
          accessible
          accessibilityLabel={`${row.name}, ${row.time}`}
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            gap: theme.space.md,
            paddingVertical: theme.space.md,
            paddingHorizontal: theme.space.lg,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text role="body" numberOfLines={1}>
              {row.name}
            </Text>
          </View>
          <Text role="body" color="labelSecondary">
            {row.time}
          </Text>
        </View>
      ))}
      {props.more > 0 && (
        <View style={{ paddingHorizontal: theme.space.lg }}>
          <Text role="caption" color="labelSecondary">
            {`and ${String(props.more)} more`}
          </Text>
        </View>
      )}
    </View>
  );
}

function Info(props: r<{ target: ConversationTarget; messageId: string }>) {
  const readModel = useReadModel();
  const { target, messageId } = props;
  const info = useQuery(
    messageInfoQuery(readModel, target.connection, target.chatKey, messageId),
  );
  const refs = info.data === undefined ? [] : infoRefs(info.data);
  const profiles = useQuery({
    ...profilesQuery(readModel, target.connection, refs),
    enabled: refs.length > 0,
  });
  if (info.isPending) return <Status text="Reading…" />;
  if (info.isError) return <Status text="Couldn't read this message's info." />;
  if (info.data.kind === "unavailable")
    return <Status text="This message is not on this phone." />;
  if (!info.data.mine)
    return <Status text="Message info is for messages you sent." />;
  const sections: InfoSections = infoSections(
    info.data,
    profilesBySender(profiles.data ?? []),
    Date.now(),
  );
  const none = sections.read.length + sections.delivered.length === 0;
  return (
    <ScrollView>
      <Section title="Read by" rows={sections.read} more={sections.readMore} />
      <Section
        title="Delivered to"
        rows={sections.delivered}
        more={sections.deliveredMore}
      />
      {none && (
        <Status text="No one has read this message yet, as far as this chat app has said." />
      )}
    </ScrollView>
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

/**
 * One message's receipts (`/message-info`, M14): who has read it and who it
 * reached, as the chat app reported them, under the platform's own header.
 * Only the account's own messages have any.
 */
export function MessageInfoScreen() {
  const params = useLocalSearchParams<{
    chatKey: string;
    network: string;
    messageId: string;
  }>();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Message Info" }} />
      {target === null || typeof params.messageId !== "string" ? (
        <Status text="This message is not on this phone." />
      ) : (
        <Info target={target} messageId={params.messageId} />
      )}
    </SafeAreaView>
  );
}
