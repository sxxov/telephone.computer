import type { QueryClient } from "@tanstack/react-query";
import { NETWORKS } from "../../lib/network";
import { chatListQuery } from "../../native/queries";
import type { ReadModel } from "../../native/read-model";
import { accountsQuery, type AccountPage } from "./accounts-query";

/**
 * Reads what Chats draws from the phone's own store before its screen exists (C146): each network's linked accounts,
 * opened one at a time in the order the screens open them, and, for every network with an account, the first page of its
 * chats. They land in the query cache under the keys the screen reads, so its first frame has the rows instead of a
 * skeleton over them. It never throws: a read that fails leaves the screen to read it again and say so.
 */
export async function readPhoneAtLaunch(
  client: QueryClient,
  readModel: ReadModel,
): Promise<void> {
  const chats: Promise<void>[] = [];
  for (const network of NETWORKS) {
    const query = accountsQuery(network);
    await client.prefetchInfiniteQuery(query);
    const page: r<AccountPage> | undefined = client.getQueryData(query.queryKey)
      ?.pages[0];
    if (page === undefined || page.accounts.length === 0) continue;
    // The chats of one network read while the next network's connector opens.
    chats.push(
      client.prefetchInfiniteQuery(chatListQuery(readModel, page.connection)),
    );
  }
  await Promise.all(chats);
}

/**
 * The launch's hold: resolves when the phone's first read is in the cache or after `budgetMs`, whichever is first. Past
 * the budget the screen draws anyway, with a placeholder per row; the read goes on and fills the same cache entries.
 */
export function holdForPhoneRead(
  read: Promise<void>,
  budgetMs: number,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, budgetMs);
    void read.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
