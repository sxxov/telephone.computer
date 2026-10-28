import type { SourceNetwork } from "@common/contracts/source";
import { chatTitle } from "../../lib";
import { useMediaImage } from "../media/api";
import { isHeld, type ChatsRow } from "./held-rows";
import type { ChatListRow } from "./merge";

/** What the kit draws of a chat's avatar: its monogram, the network at the corner, its shape, and its photo once read. */
export type ChatAvatar = {
  name: string;
  /** The photo's file; the monogram until it is there. */
  photo?: string;
  /** The chat has a photo that is still being read: its plate is empty (no initials) until the photo arrives (T13). */
  photoPending?: boolean;
  /** The network the chat is on, at the avatar's corner. */
  badge?: SourceNetwork;
  /** A group chat takes the group's shape on Android. */
  kind?: "person" | "group";
  /** The photo could not be drawn: the chat's owner may read it again. */
  onPhotoError?: () => void;
};

/** The photo a screen draws for a chat, and the call that reads it again when it could not be drawn. */
export type ChatPhoto = {
  photo?: string;
  /** The chat has a photo that is still being read (see `ChatAvatar`). */
  photoPending?: boolean;
  onPhotoError?: () => void;
};

/** A chat's avatar without its photo: the same on every screen that shows the chat (AD5-7). */
export function chatAvatarData(row: r<ChatListRow>): ChatAvatar {
  const { summary } = row;
  return {
    name: chatTitle(summary),
    badge: summary.network,
    kind: summary.kind === "group" ? "group" : "person",
  };
}

/**
 * A chat's photo, read from its source once the list around it is still, the one way every screen reads it: Chats,
 * the pickers, Search and the Space's shared chats draw the chat the same (AD5-7). A row not found (a key the list
 * no longer holds) has no photo.
 */
export function useChatPhoto(row: r<ChatsRow> | undefined): ChatPhoto {
  // A row kept from the last run has no connection yet: it reads nothing, and its photo is an empty plate until the phone's
  // own row replaces it.
  const held = row !== undefined && isHeld(row);
  const handle =
    row === undefined ? null : isHeld(row) ? row.avatar : row.summary.avatar;
  const image = useMediaImage(
    row === undefined || held ? null : row.account.connection,
    handle,
  );
  // A chat that has a photo and whose read has not answered draws its plate empty from the first frame: never its
  // initials, then an empty plate while the file loads, then the photo (a name and a photo are each one slot, T13).
  const pending = handle !== null && image.state.kind === "waiting";
  return {
    ...(image.uri === null ? {} : { photo: image.uri }),
    ...(pending ? { photoPending: true } : {}),
    onPhotoError: image.onError,
  };
}

/** A chat's whole avatar: its data and its photo (`SelectableList` reads its photos through `chatPhotos`). */
export function useChatAvatar(row: r<ChatListRow>): ChatAvatar {
  return { ...chatAvatarData(row), ...useChatPhoto(row) };
}

/**
 * A picker's reader of its chats' photos: given the picker's key of a chat, the photo of the chat behind it, as the
 * picker's rows draw them. The rows call it as they draw (a hook), so only the rows on screen read a photo.
 */
export function chatPhotos(
  rows: readonly r<ChatListRow>[],
  keyOf: (row: r<ChatListRow>) => string,
): (key: string) => ChatPhoto {
  const usePhotoOf = (key: string): ChatPhoto =>
    useChatPhoto(rows.find((row: r<ChatListRow>) => keyOf(row) === key));
  return usePhotoOf;
}
