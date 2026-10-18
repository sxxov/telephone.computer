import type { ChatRoute } from "../../conversation/routes";
import { usePaidAccount, type ReadyAccount } from "../../groups/api";
import { useChatSpace } from "../api";
import type { SourceFeatures } from "../source-features";
import { useMemoryClear } from "./MemoriesSection";
import { PrivacyView, type MemoryClearView } from "./PrivacyView";
import { useSpaceRemoval, type InSpace, type ReadyPaid } from "./SpaceSection";

export type PrivacySectionProps = {
  chat: ChatRoute;
  title: string;
  features: SourceFeatures;
};

function SharedPrivacy(
  props: r<
    PrivacySectionProps & {
      account: ReadyAccount;
      space: InSpace;
      memories: MemoryClearView;
    }
  >,
) {
  const removal = useSpaceRemoval(props.account, props.space, props.chat);
  return (
    <PrivacyView
      features={props.features}
      memories={props.memories}
      space={removal}
    />
  );
}

function AccountPrivacy(props: r<PrivacySectionProps & { paid: ReadyPaid }>) {
  const { paid, chat } = props;
  const memories = useMemoryClear(paid.account, chat, props.title);
  const space = useChatSpace(paid, chat.chatKey);
  if (space.kind !== "in")
    return (
      <PrivacyView features={props.features} memories={memories} space={null} />
    );
  return (
    <SharedPrivacy
      chat={chat}
      title={props.title}
      features={props.features}
      account={paid.account}
      space={space}
      memories={memories}
    />
  );
}

/**
 * The chat's Privacy & Security section (C137). The source's privacy settings
 * show on any phone; clearing the chat's memories needs a signed-in account,
 * and Remove from Space a chat that is in one, so each layer adds its rows
 * once what it reads is there.
 */
export function PrivacySection(props: r<PrivacySectionProps>) {
  const paid = usePaidAccount();
  if (paid.kind !== "ready")
    return (
      <PrivacyView features={props.features} memories={null} space={null} />
    );
  return <AccountPrivacy {...props} paid={paid} />;
}
