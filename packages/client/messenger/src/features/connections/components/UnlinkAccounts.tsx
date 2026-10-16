import type { SourceNetwork } from "@common/contracts/source";
import { useState } from "react";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import { ConfirmAction, Status } from "../../account/components/Form";
import { useUnlinkAccount } from "../api";
import { unlinkQuestion, unlinkText } from "../unlink-text";

const networkNames: Record<SourceNetwork, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook_messenger: "Messenger",
};

function UnlinkAccount({ account }: r<{ account: LinkedLocalAccount }>) {
  const unlink = useUnlinkAccount();
  const [asking, setAsking] = useState(false);
  const name = networkNames[account.connection.network];
  return (
    <>
      <ConfirmAction
        label={`Unlink ${name}`}
        question={unlinkQuestion(name)}
        confirmLabel={`Unlink ${name} and erase its chats from this phone`}
        asking={asking}
        disabled={unlink.isPending}
        onAsk={() => setAsking(true)}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          unlink.mutate(account);
        }}
      />
      <Status text={unlinkText(name, unlink)} />
    </>
  );
}

/** One unlink action for each account linked on this phone (M10). */
export function UnlinkAccounts(
  props: r<{ accounts: readonly LinkedLocalAccount[] }>,
) {
  return (
    <>
      {props.accounts.map((account: r<LinkedLocalAccount>) => (
        <UnlinkAccount
          key={`${account.connection.network}:${account.accountId}`}
          account={account}
        />
      ))}
    </>
  );
}
