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
import { useConfirm } from "../../../ui/form/ConfirmHost";
import { changeText, errorText } from "../../groups/text";
import { useAnnounce } from "../announce";
import { removeFromSpaceQuestion } from "../confirmations";
import { useChatSpace } from "../api";
import { removeRequest, type ChatSpace } from "../space";
import type { SpaceRemovalView } from "./PrivacyView";
import { SpaceView } from "./SpaceView";

/** A chat that is shared with a Space. */
export type InSpace = Extract<ChatSpace, { kind: "in" }>;

/** A phone with a signed-in account. */
export type ReadyPaid = Extract<PaidAccount, { kind: "ready" }>;

function Located(props: r<{ paid: ReadyPaid; chat: ChatRoute }>) {
  const router = useRouter();
  const space = useChatSpace(props.paid, props.chat.chatKey);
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
  const ask = useConfirm();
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
      ask(
        removeFromSpaceQuestion(space.name, () =>
          change.mutate(
            removeRequest(space.selection, chat.chatKey, chats.rows),
          ),
        ),
      ),
  };
}
