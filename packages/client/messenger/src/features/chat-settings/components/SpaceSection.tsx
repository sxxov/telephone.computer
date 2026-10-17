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
import { useConfirm } from "../../groups/components/form/ConfirmHost";
import { changeText, errorText } from "../../groups/text";
import { useAnnounce } from "../announce";
import { removeFromSpaceQuestion } from "../confirmations";
import { useChatSpace } from "../api";
import { removeRequest, type ChatSpace } from "../space";
import { SpaceView } from "./SpaceView";

type In = Extract<ChatSpace, { kind: "in" }>;

function RemovableSpace(
  props: r<{ account: ReadyAccount; space: In; chat: ChatRoute }>,
) {
  const router = useRouter();
  const { space, chat } = props;
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const change = useChangeSelection(props.account, space.groupId);
  const ask = useConfirm();
  const status = change.isError
    ? errorText(change.error)
    : change.data === undefined
      ? ""
      : changeText(change.data);
  // A removal that did not go through is announced; the caption under the rows says it too.
  useAnnounce(status);
  return (
    <SpaceView
      name={space.name}
      status={status}
      removing={change.isPending}
      onOpen={() =>
        router.push({ pathname: "/groups/[id]", params: { id: space.groupId } })
      }
      onAskRemove={() =>
        ask(
          removeFromSpaceQuestion(space.name, () =>
            change.mutate(
              removeRequest(space.selection, chat.chatKey, chats.rows),
            ),
          ),
        )
      }
    />
  );
}

function Located(
  props: r<{ paid: Extract<PaidAccount, { kind: "ready" }>; chat: ChatRoute }>,
) {
  const space = useChatSpace(props.paid, props.chat.chatKey);
  if (space.kind !== "in") return null;
  return (
    <RemovableSpace
      account={props.paid.account}
      space={space}
      chat={props.chat}
    />
  );
}

/**
 * The Space this chat is shared with, with Remove from Space. A chat in no
 * Space, and a phone with no signed-in account, show nothing.
 */
export function SpaceSection(props: r<{ chat: ChatRoute }>) {
  const paid = usePaidAccount();
  if (paid.kind !== "ready") return null;
  return <Located paid={paid} chat={props.chat} />;
}
