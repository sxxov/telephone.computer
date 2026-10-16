import { useRouter } from "expo-router";
import { useState } from "react";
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
import { useChatSpace } from "../api";
import { removeRequest, type ChatSpace } from "../space";
import { SpaceGroup } from "./SpaceGroup";

type In = Extract<ChatSpace, { kind: "in" }>;

function RemovableSpace(
  props: r<{ account: ReadyAccount; space: In; chat: ChatRoute }>,
) {
  const router = useRouter();
  const { space, chat } = props;
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const change = useChangeSelection(props.account, space.groupId);
  const [asking, setAsking] = useState(false);
  const status = change.isError
    ? errorText(change.error)
    : change.data === undefined
      ? ""
      : changeText(change.data);
  return (
    <SpaceGroup
      name={space.name}
      status={status}
      removing={change.isPending}
      asking={asking}
      onOpen={() =>
        router.push({ pathname: "/groups/[id]", params: { id: space.groupId } })
      }
      onAskRemove={() => setAsking(true)}
      onConfirmRemove={() => {
        setAsking(false);
        change.mutate(removeRequest(space.selection, chat.chatKey, chats.rows));
      }}
      onCancel={() => setAsking(false)}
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
