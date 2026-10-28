import type { GalleryTab } from "@common/contracts/native/gallery";
import type { MediaChange } from "@common/contracts/native/media";
import type { LocalChange } from "@common/contracts/native/read-model";
import type { SetupStatusChange } from "@common/contracts/native/setup";
import {
  createNativeBridge,
  subscribeMediaChange,
  subscribeReadModelChange,
  subscribeSetupStatusChange,
  type NativeBridgeModule,
} from "./bridge";

export type NativeBridge = Readonly<ReturnType<typeof createNativeBridge>>;

/** The device read model: typed native reads and the hints that they changed. */
export interface ReadModel {
  readonly bridge: NativeBridge;
  subscribe(listener: r<(change: r<LocalChange>) => void>): {
    remove(): void;
  };
  /** Hints that a media read ended (native/media.ts). */
  subscribeMedia(listener: r<(change: r<MediaChange>) => void>): {
    remove(): void;
  };
  /** Hints that a connection's setup checklist changed (native/setup.ts). */
  subscribeSetup(listener: r<(change: r<SetupStatusChange>) => void>): {
    remove(): void;
  };
}

export function createReadModel(native: NativeBridgeModule): ReadModel {
  return {
    bridge: createNativeBridge(native),
    subscribe: (listener: r<(change: r<LocalChange>) => void>) =>
      subscribeReadModelChange(native, listener),
    subscribeMedia: (listener: r<(change: r<MediaChange>) => void>) =>
      subscribeMediaChange(native, listener),
    subscribeSetup: (listener: r<(change: r<SetupStatusChange>) => void>) =>
      subscribeSetupStatusChange(native, listener),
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
  /** Everything read from one network's connector, whichever connection (a connector erased or unlinked). */
  ofNetwork: (network: LocalChange["network"]) =>
    ["readModel", network] as const,
  /** Every media read on one connection; clearing the media cache makes them stale. */
  medias: (connection: r<ReadConnection>) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "media",
    ] as const,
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
  /** Every message search on one connection; any change makes them stale. */
  searches: (connection: r<ReadConnection>) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "search",
    ] as const,
  /** One query's result pages in one chat, or in every chat (null). */
  search: (
    connection: r<ReadConnection>,
    chatKey: string | null,
    query: string,
  ) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "search",
      chatKey,
      query,
    ] as const,
  /** Every set of profiles read on one connection; any change reads them again. */
  profileSets: (connection: r<ReadConnection>) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "profiles",
    ] as const,
  /** The profiles of a set of senders, sorted and without repeats. */
  profiles: (connection: r<ReadConnection>, refs: readonly string[]) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "profiles",
      refs,
    ] as const,
  /** One avatar or attachment read by its media handle; a media hint names it. */
  media: (connection: r<ReadConnection>, handle: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "media",
      handle,
    ] as const,
  /** What the media read cache holds now; a clear makes it stale (M13). */
  mediaCacheSize: (connection: r<ReadConnection>) =>
    [...readModelKeys.medias(connection), "cache-size"] as const,
  /** How many chats the source muted, across the connection's accounts (M13). */
  mutedChats: (connection: r<ReadConnection>) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "muted-chats",
    ] as const,
  /** One linked account's own names (M13). */
  accountProfile: (connection: r<ReadConnection>, accountId: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "account-profile",
      accountId,
    ] as const,
  /** What one chat takes from the app (M15); change events naming the chat read it again. */
  sendCapability: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "send-capability",
      chatKey,
    ] as const,
  /** What one chat's source lets the person do in it (M14); change events naming the chat read it again. */
  chatFeatures: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "chat-features",
      chatKey,
    ] as const,
  /** Every shelf of one chat's gallery; a change naming the chat reads them again. */
  galleries: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "gallery",
      chatKey,
    ] as const,
  /** One shelf of a chat's gallery, with the counts of all three. */
  gallery: (
    connection: r<ReadConnection>,
    chatKey: string,
    tab: GalleryTab,
    limit: number,
  ) => [...readModelKeys.galleries(connection, chatKey), tab, limit] as const,
  /** A group chat's members, admins first. */
  members: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "members",
      chatKey,
    ] as const,
  /** Every read of one chat's message reactions; a change naming the chat reads the shown ones again. */
  reactionsOf: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "reactions",
      chatKey,
    ] as const,
  /** The reactions of the named messages of one chat. */
  reactions: (
    connection: r<ReadConnection>,
    chatKey: string,
    messageIds: readonly string[],
  ) => [...readModelKeys.reactionsOf(connection, chatKey), messageIds] as const,
  /** Who has read and who was delivered one message of the account's own; a change naming the chat reads it again. */
  messageInfo: (
    connection: r<ReadConnection>,
    chatKey: string,
    messageId: string,
  ) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "message-info",
      chatKey,
      messageId,
    ] as const,
  /** Every message info read of one chat. */
  messageInfosOf: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "message-info",
      chatKey,
    ] as const,
  /** Which of the named messages of one chat are starred, and the chat's starred list. */
  starsOf: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "stars",
      chatKey,
    ] as const,
  stars: (
    connection: r<ReadConnection>,
    chatKey: string,
    messageIds: readonly string[],
  ) => [...readModelKeys.starsOf(connection, chatKey), messageIds] as const,
  starred: (connection: r<ReadConnection>, chatKey: string, limit: number) =>
    [...readModelKeys.starsOf(connection, chatKey), "list", limit] as const,
  /** One message of a chat read by its source id, for a screen that opens on it. */
  message: (
    connection: r<ReadConnection>,
    chatKey: string,
    messageId: string,
  ) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "message",
      chatKey,
      messageId,
    ] as const,
  /** Every read of the messages a chat's replies quote (older than its loaded pages); a change naming the chat reads the shown ones again. */
  quotedOf: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "quoted",
      chatKey,
    ] as const,
  /** The messages the named ids point at, read by their source ids: the targets of replies in the loaded pages that are not loaded themselves. */
  quoted: (
    connection: r<ReadConnection>,
    chatKey: string,
    messageIds: readonly string[],
  ) => [...readModelKeys.quotedOf(connection, chatKey), messageIds] as const,
  /** One chat's saved sends, which change events also name. */
  sends: (connection: r<ReadConnection>, chatKey: string) =>
    [
      "readModel",
      connection.network,
      connection.connectionId,
      connection.generation,
      "sends",
      chatKey,
    ] as const,
};
