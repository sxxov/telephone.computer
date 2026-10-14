import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const key = "telephone-computer_installation-id_v1";
// Like every keychain item of the app: readable after the first unlock, by
// background work too, and never restored to another device (C102).
const options = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let installation: Promise<string> | undefined;

export function getInstallationId(): Promise<string> {
  if (installation !== undefined) return installation;
  installation = (async (): Promise<string> => {
    if (!(await SecureStore.isAvailableAsync()))
      throw new Error("Protected installation storage unavailable");
    const existing = await SecureStore.getItemAsync(key, options);
    if (existing !== null) {
      if (existing.length !== 36 || !uuid.test(existing))
        throw new Error("Invalid protected installation identity");
      return existing;
    }
    const created = Crypto.randomUUID();
    if (created.length !== 36 || !uuid.test(created))
      throw new Error("Invalid installation identity generation");
    await SecureStore.setItemAsync(key, created, options);
    if ((await SecureStore.getItemAsync(key, options)) !== created)
      throw new Error("Protected installation identity was not saved");
    return created;
  })().catch((error: unknown) => {
    installation = undefined;
    throw error;
  });
  return installation;
}
