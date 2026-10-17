import {
  RegisterDevice,
  RegisterDeviceResult,
} from "@common/contracts/http/devices";
import type {
  ApiClient,
  ApiRoute,
} from "../../../packages/client/messenger/src/api/client";

const registerDeviceRoute: ApiRoute<
  RegisterDevice,
  typeof RegisterDeviceResult
> = {
  method: "POST",
  path: "/v2/devices",
  request: RegisterDevice,
  response: RegisterDeviceResult,
};

/**
 * What the sync service does right after sign-in (the device registered fact,
 * C131): registers this phone as a device of the signed-in account. The app no
 * longer does, so a test that shares chats from a phone does it first.
 */
export async function registerPhone(
  client: ApiClient,
  installationId: string,
): Promise<RegisterDeviceResult> {
  const result = await client.call(registerDeviceRoute, { installationId });
  if (result.kind !== "response")
    throw new Error(`Device registration was ${result.kind}`);
  return result.body;
}
