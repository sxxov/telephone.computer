import { useRouter } from "expo-router";
import { useChatList } from "../../chats/api";
import { useLinkedAccounts } from "../../connections/api";
import { type ChatRoute } from "../../conversation/routes";
import {
  useChangeSelection,
  usePaidAccount,
  type PaidAccount,
  type ReadyAccount,
} from "../../groups/api";
import { changeText, errorText } from "../../groups/text";
import { useAnnounce } from "../../../ui";
import { askFirst } from "../ask";
import { removeFromSpaceQuestion } from "../confirmations";
import { useChatSpace } from "../api";
import { removeRequest, type ChatSpace } from "../space";
import type { SpaceRemovalView } from "./PrivacyView";
import { SpaceView } from "./SpaceView";

/** A chat that is shared with a Space. */
export type InSpace = Extract<ChatSpace, { kind: "in" }>;

/** A phone with a signed-in account. */
export type ReadyPaid = Extract<PaidAccount, { kind: "ready" }>;

/** The row has nowhere to open until the Space is known. */
function noOpen(): void {}

function Located(props: r<{ paid: ReadyPaid; chat: ChatRoute }>) {
  const router = useRouter();
  const space = useChatSpace(props.paid, props.chat.chatKey);
  // Which Space it is (or that it is in none) is the server's: the row is there while that is read, its value on its way.
  if (space.kind === "loading")
    return <SpaceView name={null} onOpen={noOpen} />;
  if (space.kind !== "in") return null;
  return (
    <SpaceView
      name={space.name}
      onOpen={() =>
        router.push({ pathname: "/groups/[id]", params: { id: space.groupId } })
      }
    />
  );
}

/**
 * The Space this chat is shared with. A chat in no Space, and a phone with no
 * signed-in account, show nothing.
 */
export function SpaceSection(props: r<{ chat: ChatRoute }>) {
  const paid = usePaidAccount();
  if (paid.kind !== "ready") return null;
  return <Located paid={paid} chat={props.chat} />;
}

/**
 * Taking this chat out of its Space, for the Privacy & Security section: the
 * confirmation that asks, the change it sends, and what a removal that did not
 * go through says, which is announced too.
 */
export function useSpaceRemoval(
  account: ReadyAccount,
  space: r<InSpace>,
  chat: r<ChatRoute>,
): SpaceRemovalView {
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const change = useChangeSelection(account, space.groupId);
  const status = change.isError
    ? errorText(change.error)
    : change.data === undefined
      ? ""
      : changeText(change.data);
  // A removal that did not go through is announced; the caption under the rows says it too.
  useAnnounce(status);
  return {
    name: space.name,
    status,
    removing: change.isPending,
    onAskRemove: () =>
      askFirst(removeFromSpaceQuestion(space.name), () =>
        change.mutate(removeRequest(space.selection, chat.chatKey, chats.rows)),
      ),
  };
}
