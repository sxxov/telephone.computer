import type { LocalChange } from "@common/contracts/native/read-model";
import {
  createNativeBridge,
  subscribeReadModelChange,
  type NativeBridgeModule,
} from "./bridge";

type NativeBridge = Readonly<ReturnType<typeof createNativeBridge>>;

/** The device read model: typed native reads and the hints that they changed. */
export interface ReadModel {
  readonly bridge: NativeBridge;
  subscribe(listener: r<(change: r<LocalChange>) => void>): {
    remove(): void;
  };
}

export function createReadModel(native: NativeBridgeModule): ReadModel {
  return {
    bridge: createNativeBridge(native),
    subscribe: (listener: r<(change: r<LocalChange>) => void>) =>
      subscribeReadModelChange(native, listener),
  };
}

/** The open connection a read names; a reopened connector has a new generation. */
export type ReadConnection = Pick<
  LocalChange,
  "network" | "connectionId" | "generation"
>;

/** A key for a connector that is not open; a query under it never runs. */
export function unopenedConnection(
  network: LocalChange["network"],
): ReadConnection {
  return { network, connectionId: "-", generation: "-" };
}

/** Query keys for native reads: (connection, generation) and (…, chat key). */
export const readModelKeys = {
  chats: (connection: r<ReadConnection>) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "chats",
    ] as const,
  timeline: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "timeline",
      chatKey,
    ] as const,
};

/** The part of the query client a change needs (TanStack's QueryClient). */
export interface QueryInvalidator {
  invalidateQueries(
    filters: r<{ queryKey: readonly unknown[]; exact: boolean }>,
  ): Promise<void>;
}

/**
 * A change refetches the connection's chat list (order, previews and unread
 * counts move) and each named chat's timeline. Mounted queries refetch at
 * once; the others refetch when next shown.
 */
async function invalidateChange(
  client: QueryInvalidator,
  change: r<LocalChange>,
): Promise<void> {
  await Promise.all([
    client.invalidateQueries({
      queryKey: readModelKeys.chats(change),
      exact: true,
    }),
    ...change.chatKeys.map((chatKey: string) =>
      client.invalidateQueries({
        queryKey: readModelKeys.timeline(change, chatKey),
        exact: true,
      }),
    ),
  ]);
}

/** Invalidates queries on every native change event until the returned stop. */
export function bindReadModelChanges(
  client: QueryInvalidator,
  readModel: ReadModel,
): () => void {
  const subscription = readModel.subscribe((change: r<LocalChange>) => {
    void invalidateChange(client, change);
  });
  return () => subscription.remove();
}
