import { useLocalSearchParams } from "expo-router";
import { notOnThisPhone } from "../../../lib/copy";
import { EmptyState, FormScreen, PagedSection } from "../../../ui";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { openGalleryLink } from "../api";
import { textRowContent, type TextRow } from "../rows";
import { useStarredRows } from "../starred-rows";

/** The starred messages as native list rows, newest first, read a page at a time. */
function Starred(props: r<{ target: ConversationTarget }>) {
  const read = useStarredRows(props.target);
  return (
    <FormScreen>
      <PagedSection
        noun="starred messages"
        empty="No starred messages yet."
        read={read}
        row={(row: r<TextRow>) => textRowContent(row, openGalleryLink)}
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
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  if (target === null || target.chat === null)
    return <EmptyState title={notOnThisPhone("chat")} />;
  return <Starred target={target} />;
}
