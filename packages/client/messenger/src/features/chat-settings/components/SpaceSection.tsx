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
import { SpaceView, type SpaceRemovalView } from "./SpaceView";

/** A chat that is shared with a Space. */
type InSpace = Extract<ChatSpace, { kind: "in" }>;

/** A phone with a signed-in account. */
type ReadyPaid = Extract<PaidAccount, { kind: "ready" }>;

function Shared(
  props: r<{ account: ReadyAccount; space: InSpace; chat: ChatRoute }>,
) {
  const router = useRouter();
  const { space } = props;
  const removal = useSpaceRemoval(props.account, space, props.chat);
  return (
    <SpaceView
      name={space.name}
      removal={removal}
      onOpen={() =>
        router.push({ pathname: "/groups/[id]", params: { id: space.groupId } })
      }
    />
  );
}

function Located(props: r<{ paid: ReadyPaid; chat: ChatRoute }>) {
  const space = useChatSpace(props.paid, props.chat.chatKey);
  if (space.kind !== "in") return null;
  return (
    <Shared account={props.paid.account} space={space} chat={props.chat} />
  );
}

/**
 * The Space this chat is shared with, and Remove from Space at its end
 * (ui.md 3.5). A chat in no Space, and a phone with no signed-in account, show
 * nothing.
 */
export function SpaceSection(props: r<{ chat: ChatRoute }>) {
  const paid = usePaidAccount();
  if (paid.kind !== "ready") return null;
  return <Located paid={paid} chat={props.chat} />;
}

/**
 * Taking this chat out of its Space, for the Space section: the confirmation
 * that asks, the change it sends, and what a removal that did not go through
 * says, which is announced too.
 */
function useSpaceRemoval(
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
    status,
    removing: change.isPending,
    onAskRemove: () =>
      askFirst(removeFromSpaceQuestion(space.name), () =>
        change.mutate(removeRequest(space.selection, chat.chatKey, chats.rows)),
      ),
  };
}
