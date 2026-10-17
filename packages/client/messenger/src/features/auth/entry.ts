import { useSyncExternalStore } from "react";
import { useApi } from "../../api/context";
import { useLocalStores } from "../../db/stores";
import { useAccount, type Account } from "../account/api";
import { useLinkedAccounts } from "../connections/api";
import { useSessionPresent } from "./api";
import {
  decideEntry,
  entryProgress,
  firstRun,
  linkedState,
  type Entry,
  type EntryInput,
} from "./first-run";
import { firstRunRecord } from "./first-run-state";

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
 * Where the app opens, from the keychain, the first run's record, the
 * connectors and what the API said about the account: the first run, or
 * Chats. `settled` is true once what the decision needs was read, so the
 * caller can note that the decision was made.
 */
export function useEntry(inFirstRun: boolean): {
  entry: Entry;
  settled: boolean;
} {
  const api = useApi();
  const session = useSessionPresent();
  const account = useAccount();
  const linked = useLinkedAccounts();
  const stores = useLocalStores();
  const snapshot = useSyncExternalStore(
    firstRunRecord.subscribe,
    firstRunRecord.snapshot,
  );
  const state = linkedState(linked.inventory, linked.accounts.length);
  const owner = account.data?.kind === "signed_in" ? account.data.userId : null;
  const progress = entryProgress(stores.isError, snapshot, owner);
  const linkedKnown = state === "some" || state === "none";
  const sessionNow = sessionState(api !== null, session);
  return {
    entry: decideEntry({
      inFirstRun,
      session: sessionNow,
      account: accountState(account.data),
      linked: state,
      progress,
      linkedChecked: firstRun.linkedChecked,
    }),
    // A record that is kept needs no connectors to decide; none needs their answer.
    settled:
      sessionNow !== "unknown" &&
      progress.kind !== "loading" &&
      (progress.kind !== "none" || linkedKnown),
  };
}
