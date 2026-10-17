import {
  RegisterChats,
  RegisterChatsResult,
} from "@common/contracts/http/chats";
import { CHAT_REGISTRATION_MAX } from "@common/contracts/limits";
import type { CanonicalChatRef } from "@common/contracts/source";
import { ApiError, type ApiClient, type ApiRoute } from "../../api/client";
import { call, changeSelection, GroupSessionError } from "./requests";
import type { SelectionChange } from "./selection";

const registerChatsRoute: ApiRoute<RegisterChats, typeof RegisterChatsResult> =
  {
    method: "PUT",
    path: "/v2/chats",
    request: RegisterChats,
    response: RegisterChatsResult,
  };

/** A chat on this phone: its identity and the key the device derived. */
export type ChatIdentity = {
  readonly chatKey: string;
  readonly chat: r<CanonicalChatRef>;
};

/**
 * Why this phone could not register chats: the API does not know the phone as
 * a device yet. The sync service registers it right after sign-in (the device
 * registered fact, C131), so a try again a moment later finds it; this call no
 * longer registers the phone itself.
 */
export type DeviceRefusal = "device_not_registered";

async function registerPage(
  client: ApiClient,
  page: readonly r<ChatIdentity>[],
): Promise<DeviceRefusal | null> {
  // Declared fields only: the request schema refuses anything else.
  const body = {
    chats: page.map((item: r<ChatIdentity>) => ({
      network: item.chat.network,
      accountId: item.chat.accountId,
      ...(item.chat.realmId === undefined
        ? {}
        : { realmId: item.chat.realmId }),
      conversationId: item.chat.conversationId,
    })),
  };
  const result = await call(client, registerChatsRoute, body);
  if (result.kind === "device_registration_required")
    return "device_not_registered";
  if (result.kind === "unauthenticated")
    throw new GroupSessionError("unauthenticated");
  // The server and the device derive the same key (target §3); a different
  // key would make the app assign a chat it does not show.
  if (
    result.items.length !== page.length ||
    result.items.some(
      (item: r<{ chatKey: string }>, index: number) =>
        item.chatKey !== page[index]!.chatKey,
    )
  )
    throw new ApiError("invalid_response", 200);
  return null;
}

/**
 * Registers chats with the API a page at a time. Registration is idempotent,
 * so a retry is safe.
 */
export async function registerChats(
  client: ApiClient,
  chats: readonly r<ChatIdentity>[],
): Promise<DeviceRefusal | "registered"> {
  for (let start = 0; start < chats.length; start += CHAT_REGISTRATION_MAX) {
    const refused = await registerPage(
      client,
      chats.slice(start, start + CHAT_REGISTRATION_MAX),
    );
    if (refused !== null) return refused;
  }
  return "registered";
}

/**
 * Registers the chats a change names, then applies the change. `settled`
 * runs once the change settles, whatever its answer: the sync services then
 * ask about the chats it may have funded at once (M3c), and a service
 * waiting for this phone to register finds the chats already assigned, not
 * unfunded (M2f). A change refused at registration changed nothing.
 */
export async function changeRegisteredSelection(
  client: ApiClient,
  groupId: string,
  change: r<SelectionChange>,
  chats: readonly r<ChatIdentity>[],
  settled: () => void,
) {
  const outcome = await registerChats(client, chats);
  if (outcome !== "registered") return outcome;
  try {
    return await changeSelection(client, groupId, change);
  } finally {
    settled();
  }
}
