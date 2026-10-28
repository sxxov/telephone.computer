import { useState } from "react";
import { useDeviceSecurity } from "../../../security/api";
import { passcodeNotice } from "../../../security/notice";
import { useSignedInAccount, type SignedInAccount } from "../../api";
import { deletionText, type DeleteOutcome } from "../../deletion";
import {
  isDeleted,
  useAccountDeletion,
  useDevicesView,
} from "../../settings-account";
import { DevicesGroup, type DeviceView } from "./DevicesGroup";
import { pendingRead } from "./pendingRead";
import { PrivacyGroup } from "./PrivacyGroup";

function Devices(props: r<{ account: SignedInAccount }>) {
  const view = useDevicesView(props.account);
  return (
    <DevicesGroup
      read={view.read}
      footer={view.footer}
      revoking={view.revoking}
    />
  );
}

/**
 * The account's devices; nothing while nobody is signed in. While the account is still being read (`checking`) the
 * group holds its place with its placeholder rows, so the groups under it do not move down when the account arrives.
 */
export function DevicesSection(props: r<{ checking: boolean }>) {
  const account = useSignedInAccount();
  if (account !== null) return <Devices account={account} />;
  return props.checking ? (
    <DevicesGroup read={pendingRead<DeviceView>()} footer="" revoking={false} />
  ) : null;
}

type PrivacyState = {
  notice: string | null;
  outcome: DeleteOutcome | undefined;
  onOutcome: (outcome: DeleteOutcome) => void;
};

/** Privacy for a signed-in account: the passcode warning, and deleting the account. */
function SignedInPrivacy(
  props: r<PrivacyState & { account: SignedInAccount }>,
) {
  const deletion = useAccountDeletion(
    props.account,
    props.outcome,
    props.onOutcome,
  );
  return (
    <PrivacyGroup
      passcodeNotice={props.notice}
      status={deletion.status}
      deleted={isDeleted(props.outcome)}
      deleting={deletion.deleting}
      canDelete
      onAsk={deletion.onAsk}
    />
  );
}

/**
 * The privacy group: the passcode warning, and the account's deletion. The
 * answer to a deletion is kept here, because once the account is gone the
 * signed-in view is gone too.
 */
export function PrivacySection() {
  const account = useSignedInAccount();
  const security = useDeviceSecurity();
  const [outcome, setOutcome] = useState<DeleteOutcome | undefined>(undefined);
  const notice = passcodeNotice(security.data);
  if (account !== null)
    return (
      <SignedInPrivacy
        account={account}
        notice={notice}
        outcome={outcome}
        onOutcome={setOutcome}
      />
    );
  return (
    <PrivacyGroup
      passcodeNotice={notice}
      status={deletionText(outcome)}
      deleted={isDeleted(outcome)}
      deleting={false}
      canDelete={false}
      onAsk={() => undefined}
    />
  );
}
