import { useLocalSearchParams } from "expo-router";
import { notOnThisPhone } from "../../../lib/copy";
import { EmptyState, FormScreen, PagedSection, Surface } from "../../../ui";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { useRememberedShape } from "../../last-known";
import { openGalleryLink } from "../api";
import { textRowContent, type TextRow } from "../rows";
import { useStarredRows } from "../starred-rows";

/** What a starred message's row will be while the first page is read: its words and the line under them (C146). */
const STARRED_ROWS = {
  subtitle: true,
  rows: 2,
  label: "Loading starred messages",
} as const;

/** The starred messages as native list rows, newest first, read a page at a time. */
function Starred(props: r<{ target: ConversationTarget }>) {
  const read = useStarredRows(props.target);
  const skeleton = useRememberedShape(
    STARRED_ROWS,
    `chat.starred.${props.target.chatKey}`,
    read,
  );
  // Nothing starred is the page's whole state, drawn as every empty page is (the kit's one empty state), not a card row.
  if (read.state === "empty")
    return (
      <Surface level="base" layout={{ flex: "fill" }}>
        <EmptyState
          icon="star"
          title="No starred messages yet."
          body="Messages you star in this chat show up here."
        />
      </Surface>
    );
  return (
    <FormScreen>
      <PagedSection
        noun="starred messages"
        empty="No starred messages yet."
        read={read}
        skeleton={skeleton}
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
