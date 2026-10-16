import { useApi } from "../../api/context";
import { useAccount, type Account } from "../account/api";
import { useLinkedAccounts } from "../connections/api";
import { useSessionPresent } from "./api";
import {
  decideEntry,
  firstRun,
  linkedState,
  type Entry,
  type EntryInput,
} from "./first-run";

function accountState(data: r<Account> | undefined): EntryInput["account"] {
  switch (data?.kind) {
    case undefined:
      return "unknown";
    case "signed_in":
      return "signed_in";
    case "signed_out":
      return "signed_out";
    case "upgrade_required":
      return "other";
  }
}

function sessionState(
  configured: boolean,
  session: r<{ data: boolean | undefined; isError: boolean }>,
): EntryInput["session"] {
  if (!configured) return "unconfigured";
  if (session.isError) return "unreadable";
  if (session.data === undefined) return "unknown";
  return session.data ? "present" : "none";
}

/**
 * Where the app opens, from the keychain, the connectors and what the API said
 * about the account: the first run, or Chats. `linkedKnown` is true once the
 * connectors were read, so the caller can note that the check was made.
 */
export function useEntry(inFirstRun: boolean): {
  entry: Entry;
  linkedKnown: boolean;
} {
  const api = useApi();
  const session = useSessionPresent();
  const account = useAccount();
  const linked = useLinkedAccounts();
  const state = linkedState(linked.inventory, linked.accounts.length);
  return {
    entry: decideEntry({
      inFirstRun,
      session: sessionState(api !== null, session),
      account: accountState(account.data),
      linked: state,
      linkedChecked: firstRun.linkedChecked,
    }),
    linkedKnown: state === "some" || state === "none",
  };
}
