import type { LocalConnection } from "@common/contracts/connector";
import type { ReadAccountProfileResponse } from "@common/contracts/native/account";
import type { NativeBridge } from "../../native/read-model";

/** One account's own names, read through the generated bridge (M13). */
export function readAccountProfile(
  bridge: Pick<NativeBridge, "readAccountProfile">,
  connection: r<LocalConnection>,
  accountId: string,
): Promise<ReadAccountProfileResponse> {
  return bridge.readAccountProfile({
    network: connection.network,
    connectionId: connection.connectionId,
    generation: connection.generation,
    accountId,
  });
}

/**
 * The line that says which account a linked app is, under its name in
 * Settings: WhatsApp by its number, Instagram by its handle (or its name
 * until the source gives a handle), Messenger by its name. Null when the
 * device does not know yet.
 */
export function accountDetail(
  network: LocalConnection["network"],
  profile: r<ReadAccountProfileResponse> | undefined,
): string | null {
  if (profile === undefined) return null;
  switch (network) {
    case "whatsapp":
      return profile.phone ?? profile.name;
    case "instagram":
      return profile.handle === null ? profile.name : `@${profile.handle}`;
    case "facebook_messenger":
      return profile.name;
  }
}
