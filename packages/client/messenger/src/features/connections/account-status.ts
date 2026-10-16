import type { LocalConnection } from "@common/contracts/connector";
import { NATIVE_ACCOUNT_QUIET_DAYS } from "@common/contracts/limits";
import type { ReadAccountStatusResponse } from "@common/contracts/native/account";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import type { NativeBridge } from "../../native/read-model";

// What the connector runtime says about one account's source (C130, M12):
// slowed down by a rate limit, restricted by a ban or a checkpoint, or quiet
// long enough that the phone that owns the account should be opened. The
// runtime decides; this is how the app reads and words it.

const networkNames: Record<LocalConnection["network"], string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook_messenger: "Messenger",
};

/** One account's state, read through the generated bridge. */
export function readAccountStatus(
  bridge: Pick<NativeBridge, "readAccountStatus">,
  connection: r<LocalConnection>,
  accountId: string,
): Promise<ReadAccountStatusResponse> {
  return bridge.readAccountStatus({
    network: connection.network,
    connectionId: connection.connectionId,
    generation: connection.generation,
    accountId,
  });
}

/** A line for an account row: `warning` still works, `blocked` does not send or sync. */
export type AccountNotice = {
  tone: "warning" | "blocked";
  text: string;
};

export type AccountState = ReadAccountStatusResponse["state"];

/**
 * Whether sends and sync are held back in this state. The draft of a held
 * send stays, and is delivered again when the account is not held.
 */
function isHeldState(state: AccountState | undefined): boolean {
  return state === "waiting" || state === "restricted";
}

/** How long until `retryAt`, in the words a person uses; "shortly" when it is not known or is past. */
function untilText(retryAt: string | null, now: number): string {
  if (retryAt === null) return "shortly";
  const minutes = Math.ceil((Date.parse(retryAt) - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 1) return "shortly";
  if (minutes < 120) return `in about ${String(minutes)} minutes`;
  return `in about ${String(Math.ceil(minutes / 60))} hours`;
}

function restrictedText(
  name: string,
  reason: string | null,
  retryAt: string | null,
  now: number,
): string {
  if (reason === "meta_checkpoint" || reason === "meta_challenge")
    return `${name} wants you to confirm it is you. Sending and syncing are paused. Finish the check in the ${name} app or on its website, then link the account again.`;
  if (reason === "meta_suspended")
    return `${name} suspended this account. Sending and syncing are paused. Check the ${name} app to see why.`;
  return retryAt === null
    ? `${name} limited this account for a while. Sending and syncing are paused until ${name} lifts it. Open ${name} on your phone to see why.`
    : `${name} limited this account for a while. Sending and syncing are paused and should resume ${untilText(retryAt, now)}. Open ${name} on your phone to see why.`;
}

/**
 * The line an account row shows for its state, or null when nothing is held
 * back or asked of the person. It names the network and never any content.
 */
export function accountNotice(
  network: LocalConnection["network"],
  status: r<ReadAccountStatusResponse> | undefined,
  now: number,
): AccountNotice | null {
  if (status === undefined) return null;
  const name = networkNames[network];
  switch (status.state) {
    case "ok":
      return null;
    case "waiting":
      return {
        tone: "blocked",
        text: `${name} asked this phone to slow down. Sending resumes ${untilText(status.retryAt, now)}; what you send now waits.`,
      };
    case "restricted":
      return {
        tone: "blocked",
        text: restrictedText(name, status.reason, status.retryAt, now),
      };
    case "needs_primary_phone":
      return {
        tone: "warning",
        text: `Open ${name} on your phone. This account has not heard from ${name} for ${String(NATIVE_ACCOUNT_QUIET_DAYS)} days, and ${name} unlinks other devices after about 14.`,
      };
  }
}

/**
 * The accounts held back before that are not now, by the account's key: the
 * sends that waited for them are delivered again.
 */
export function recoveredAccounts(
  before: ReadonlyMap<string, AccountState>,
  after: ReadonlyMap<string, AccountState>,
): string[] {
  return [...after.entries()]
    .filter(
      ([key, state]: readonly [string, AccountState]) =>
        isHeldState(before.get(key)) && !isHeldState(state),
    )
    .map(([key]: readonly [string, AccountState]) => key);
}

/**
 * Each account's notice, in the accounts' order; null where nothing is held
 * back or asked. `statuses` are the accounts' states as read, undefined until
 * read.
 */
export function accountNotices(
  accounts: readonly r<LinkedLocalAccount>[],
  statuses: readonly (r<ReadAccountStatusResponse> | undefined)[],
  now: number,
): (AccountNotice | null)[] {
  return accounts.map((account: r<LinkedLocalAccount>, index: number) =>
    accountNotice(account.connection.network, statuses[index], now),
  );
}

/**
 * The distinct notices of all accounts, blocked ones first: what Chats says
 * above the list. Two accounts in one state say it once.
 */
export function distinctNotices(
  notices: readonly (r<AccountNotice> | null)[],
): AccountNotice[] {
  const seen = new Set<string>();
  const distinct: AccountNotice[] = [];
  for (const notice of notices) {
    if (notice === null || seen.has(notice.text)) continue;
    seen.add(notice.text);
    distinct.push(notice);
  }
  return distinct.sort(
    (a: r<AccountNotice>, b: r<AccountNotice>) =>
      Number(b.tone === "blocked") - Number(a.tone === "blocked"),
  );
}
