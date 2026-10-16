import type { GroupIcon } from "@common/contracts/http/group-icons";
import { useAccountMutation, type ReadyAccount } from "../api";
import { setGroupIcon } from "../requests";

/** Sets the Space's icon, or takes it away with `null`; only its owner may. */
export function useSetGroupIcon(account: ReadyAccount, groupId: string) {
  return useAccountMutation(account, (icon: r<GroupIcon> | null) =>
    setGroupIcon(account.api.client, groupId, icon),
  );
}
