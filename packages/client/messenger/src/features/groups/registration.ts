import {
  RegisterChats,
  RegisterChatsResult,
} from "@common/contracts/http/chats";
import {
  RegisterDevice,
  RegisterDeviceResult,
} from "@common/contracts/http/devices";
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
const registerDeviceRoute: ApiRoute<
  RegisterDevice,
  typeof RegisterDeviceResult
> = {
  method: "POST",
  path: "/v2/devices",
  request: RegisterDevice,
  response: RegisterDeviceResult,
};

/** A chat on this phone: its identity and the key the device derived. */
export type ChatIdentity = {
  readonly chatKey: string;
  readonly chat: r<CanonicalChatRef>;
};

/** Why this phone could not register chats; the account must sign in again. */
export type DeviceRefusal = "device_revoked" | "session_bound_to_other_device";

/**
 * This phone's installation id: read when the API first asks for it, and
 * forgotten once the account revoked it, so the next read is a fresh one.
 */
export type Installation = {
  readonly read: () => Promise<string>;
  readonly forget: () => Promise<void>;
  /** The phone's model, when the app can name it; the API lists it with the device (M13). */
  readonly model?: string | null;
};

async function registerOnce(
  client: ApiClient,
  installation: r<Installation>,
): Promise<DeviceRefusal | null> {
  const device = await call(client, registerDeviceRoute, {
    installationId: await installation.read(),
    ...(installation.model == null ? {} : { model: installation.model }),
  });
  switch (device.kind) {
    case "registered":
    case "confirmed":
      return null;
    case "device_revoked":
    case "session_bound_to_other_device":
      return device.kind;
    case "unauthenticated":
      throw new GroupSessionError("unauthenticated");
  }
}

/**
 * Registers this phone. An installation the account revoked stays revoked
 * (P3-14): this phone, signed in again, forgets its id and registers once
 * more as a new device under a fresh one.
 */
export async function registerDevice(
  client: ApiClient,
  installation: r<Installation>,
): Promise<DeviceRefusal | null> {
  const refused = await registerOnce(client, installation);
  if (refused !== "device_revoked") return refused;
  await installation.forget();
  return registerOnce(client, installation);
}

async function registerPage(
  client: ApiClient,
  page: readonly r<ChatIdentity>[],
  installation: r<Installation>,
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
  let result = await call(client, registerChatsRoute, body);
  if (result.kind === "device_registration_required") {
    const refused = await registerDevice(client, installation);
    if (refused !== null) return refused;
    result = await call(client, registerChatsRoute, body);
  }
  if (result.kind === "unauthenticated")
    throw new GroupSessionError("unauthenticated");
  if (result.kind !== "registered") throw new ApiError("invalid_response", 409);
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
 * Registers chats with the API a page at a time, registering this phone
 * first when the API asks. Registration is idempotent, so a retry is safe.
 */
export async function registerChats(
  client: ApiClient,
  chats: readonly r<ChatIdentity>[],
  installation: r<Installation>,
): Promise<DeviceRefusal | "registered"> {
  for (let start = 0; start < chats.length; start += CHAT_REGISTRATION_MAX) {
    const refused = await registerPage(
      client,
      chats.slice(start, start + CHAT_REGISTRATION_MAX),
      installation,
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
  installation: r<Installation>,
  settled: () => void,
) {
  const outcome = await registerChats(client, chats, installation);
  if (outcome !== "registered") return outcome;
  try {
    return await changeSelection(client, groupId, change);
  } finally {
    settled();
  }
}
