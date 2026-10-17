import type { ApiClient } from "../../api/client";
import { GroupSessionError } from "../groups/requests";
import {
  registerDevice,
  type DeviceRefusal,
  type Installation,
} from "../groups/registration";

/** How the registration at app start ended. */
export type StartRegistration = "registered" | DeviceRefusal | "failed";

/**
 * Registers this phone as a device of the signed-in account when the app
 * starts. Registering chats registers the phone only when the API asks (the
 * first chat the person shares), but the sync service and the push capability
 * need the device earlier: a Space made while this phone listed no chat has
 * none, and the service halts on `device_registration_required` and the
 * relay answers `device_required`. Registration is idempotent, so a start
 * that finds the phone registered changes nothing.
 *
 * A registered phone tells the sync services and push (`registered`), which
 * run again at once. A refusal (the account revoked this installation twice
 * over, or the session belongs to another device) is the same answer a change
 * of selection gets: nothing is announced, and the account signs in again. A
 * signed-out session or an app too old for the API reaches the API events
 * (401 and 426); any other failure is reported and leaves the phone to
 * register when it first shares a chat, as before.
 */
export async function registerDeviceAtStart(
  client: ApiClient,
  installation: r<Installation>,
  registered: () => void,
  report: (error: unknown) => void,
): Promise<StartRegistration> {
  try {
    const refused = await registerDevice(client, installation);
    if (refused !== null) return refused;
  } catch (error: unknown) {
    if (!(error instanceof GroupSessionError)) report(error);
    return "failed";
  }
  registered();
  return "registered";
}
