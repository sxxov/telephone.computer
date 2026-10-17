import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useReadModel } from "../../../native/context";
import { profilesQuery } from "../../../native/queries";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { profilesBySender, senderLabel } from "../../conversation/senders";
import { FormScreen } from "../../groups/components/form/FormScreen";
import { useStarred } from "../api";
import { PagedRows } from "../components/PagedRows";
import { moreOf } from "../paging";
import { listState } from "../rows";
import { starredEvents, starredRowOf, starredSenders } from "../starred";

const TEXTS = {
  reading: "Reading…",
  failed: "Couldn't read this chat's starred messages.",
  empty: "No starred messages yet.",
};

/** The starred messages as native list rows, newest first. */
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
  const now = Date.now();
  const name = (senderId: string): string | null =>
    target.group !== true
      ? null
      : senderId === ownId
        ? "You"
        : senderLabel(senderId, names.get(senderId)).text;
  return (
    <FormScreen>
      <PagedRows
        state={listState(starred, events.length)}
        texts={TEXTS}
        onRetry={() => void starred.refetch()}
        rows={events.map((event) =>
          starredRowOf(event, name(event.senderId), now),
        )}
        more={moreOf(starred)}
      />
    </FormScreen>
  );
}

/**
 * A chat's starred messages (`/chat-starred/[chatKey]`, M14), newest first, as
 * native list rows under the platform's own bar. Stars the chat app set before
 * this phone linked appear once it syncs them.
 */
export function StarredScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const theme = useTheme();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  if (target === null || target.chat === null)
    return (
      <View style={{ padding: theme.space.xl }}>
        <Text role="body" color="mutedForeground" center>
          This chat is not on this phone.
        </Text>
      </View>
    );
  return <Starred target={target} />;
}
