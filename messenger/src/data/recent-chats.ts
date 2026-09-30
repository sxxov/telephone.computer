import {
  canonicalChatKey,
  type CanonicalChatRef,
} from "@telephone/contracts/source";
import type {
  LocalConnectorEvent,
  LocalRecentEventPage,
} from "@telephone/contracts/connector";
import type { LinkedLocalAccount } from "../connectors/runtime";

const MAX_RECENT_ACCOUNTS = 6;
const MAX_RECENT_EVENTS_PER_PAGE = 40;

type RecentEvent = Extract<
  LocalConnectorEvent,
  { kind: "message" | "message_changed" }
>;

export interface RecentChatSample {
  account: LinkedLocalAccount;
  page: LocalRecentEventPage;
}

export interface RecentChatRow {
  key: string;
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  page: LocalRecentEventPage;
  latest: RecentEvent;
}

export function roundRobinAccounts(
  accounts: r<readonly LinkedLocalAccount[]>,
): LinkedLocalAccount[] {
  const byNetwork = new Map<string, LinkedLocalAccount[]>();
  const seen = new Set<string>();
  let networkLength = 0;
  for (const account of accounts) {
    const identity = JSON.stringify([
      account.connection.network,
      account.accountId,
      account.connection.connectionId,
      account.connection.generation,
    ]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const networkAccounts = byNetwork.get(account.connection.network);
    if (networkAccounts === undefined) {
      byNetwork.set(account.connection.network, [account]);
    } else {
      networkAccounts.push(account);
    }
    networkLength = Math.max(
      networkLength,
      byNetwork.get(account.connection.network)?.length ?? 0,
    );
  }

  const networks = [...byNetwork.keys()].sort();
  const ordered: LinkedLocalAccount[] = [];
  for (let index = 0; index < networkLength; index += 1) {
    for (const network of networks) {
      const account = byNetwork.get(network)?.[index];
      if (account !== undefined) ordered.push(account);
    }
  }
  return ordered;
}

export function recentChatRows(
  samples: re<RecentChatSample[]>,
): RecentChatRow[] {
  const rowsByKey = new Map<string, RecentChatRow>();
  const sampleCount = Math.min(samples.length, MAX_RECENT_ACCOUNTS);
  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
    const sample = samples[sampleIndex];
    if (sample === undefined) continue;
    const eventCount = Math.min(
      sample.page.events.length,
      MAX_RECENT_EVENTS_PER_PAGE,
    );
    for (let eventIndex = 0; eventIndex < eventCount; eventIndex += 1) {
      const event = sample.page.events[eventIndex];
      if (
        event === undefined ||
        (event.kind !== "message" && event.kind !== "message_changed")
      ) {
        continue;
      }
      const chat = event.source.chat;
      const key = canonicalChatKey(chat);
      const current = rowsByKey.get(key);
      if (
        current === undefined ||
        compareSequences(event.sequence, current.latest.sequence) > 0
      ) {
        rowsByKey.set(key, {
          key,
          account: sample.account,
          chat,
          page: sample.page,
          latest: event,
        });
      }
    }
  }

  return [...rowsByKey.values()].sort(
    (left: r<RecentChatRow>, right: r<RecentChatRow>) => {
      const timeOrder = compareObservedAt(
        left.latest.observedAt,
        right.latest.observedAt,
      );
      if (timeOrder !== 0) return timeOrder;
      return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
    },
  );
}

function compareSequences(left: r<string>, right: r<string>): number {
  if (left.length !== right.length) return left.length > right.length ? 1 : -1;
  return left === right ? 0 : left > right ? 1 : -1;
}

function compareObservedAt(
  left: re<string | undefined>,
  right: re<string | undefined>,
): number {
  if (left === undefined) return right === undefined ? 0 : 1;
  if (right === undefined) return -1;
  return Date.parse(right) - Date.parse(left);
}
