import type { LocalConnection } from "@common/contracts/connector";
import type { PushCapabilityResult } from "@common/contracts/http/push";
import type {
  RegisterSourcePushRequest,
  RegisterSourcePushResponse,
} from "@common/contracts/native/push";
import type {
  ClearPushRegistrationRequest,
  ClearPushRegistrationResponse,
  SetPushRegistrationRequest,
  SetPushRegistrationResponse,
} from "@common/contracts/native/device";
import { ArkErrors, type } from "arktype";
import type { SecretStore } from "../../auth/session";
import type { RelayClient } from "./relay";

/** What the phone keeps of one network's relay registration, in the keychain. */
const StoredRegistration = type({
  relayOrigin: "string > 0",
  registrationId: "string > 0",
  // Authenticates rotate and revoke: a secret, so it stays in the keychain.
  manageToken: "string > 0",
  // The web push endpoint the source pushes to: a secret URL.
  endpoint: "string > 0",
  token: "string > 0",
});
type StoredRegistration = typeof StoredRegistration.infer;

export interface RegistrationStore {
  read(network: string): Promise<StoredRegistration | null>;
  write(network: string, registration: r<StoredRegistration>): Promise<void>;
  remove(network: string): Promise<void>;
}

/** Each network's registration in the keychain, with the session's protection class (C102). */
export function registrationStore(store: r<SecretStore>): RegistrationStore {
  const key = (network: string) => `telephone-computer_push_${network}`;
  return {
    read: async (network: string) => {
      const text = await store.getItemAsync(key(network));
      if (text === null) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        // An unreadable record registers again.
        if (error instanceof SyntaxError) return null;
        throw error;
      }
      const stored = StoredRegistration(parsed);
      return stored instanceof ArkErrors ? null : stored;
    },
    write: (network: string, registration: r<StoredRegistration>) =>
      store.setItemAsync(key(network), JSON.stringify(registration)),
    remove: (network: string) => store.deleteItemAsync(key(network)),
  };
}

export type PushDeps = {
  relay: RelayClient;
  store: RegistrationStore;
  /** This installation's FCM token; null where the build has no Firebase. */
  readToken(): Promise<string | null>;
  /** `POST /v2/devices/push-capability` on the API. */
  capability(): Promise<PushCapabilityResult | { kind: "unsupported" }>;
  setRegistration(
    request: r<SetPushRegistrationRequest>,
  ): Promise<SetPushRegistrationResponse>;
  /** Makes the native receiver forget the network's registrations (M10). */
  clearRegistration(
    request: r<ClearPushRegistrationRequest>,
  ): Promise<ClearPushRegistrationResponse>;
  registerSource(
    request: r<RegisterSourcePushRequest>,
  ): Promise<RegisterSourcePushResponse>;
};

export type PushOutcome =
  | { kind: "push_unavailable" }
  | { kind: "not_registered"; reason: string }
  | {
      kind: "registered" | "rotated" | "unchanged";
      armed: boolean;
      sourceRegistered: number;
      /** Linked accounts the source logged out; they push again once linked again. */
      sourceLoggedOut: number;
    };

type Registered =
  | { kind: "registered" | "rotated" | "unchanged"; stored: StoredRegistration }
  | { kind: "not_registered"; reason: string };

/** A new registration: a capability from the API, then the relay. */
async function register(
  deps: r<PushDeps>,
  network: LocalConnection["network"],
  token: string,
): Promise<Registered> {
  const capability = await deps.capability();
  if (capability.kind !== "issued")
    return { kind: "not_registered", reason: capability.kind };
  const created = await deps.relay.register(capability.capability, {
    network,
    destination: { platform: "fcm", token },
  });
  if (created.kind !== "registered")
    return { kind: "not_registered", reason: created.kind };
  const stored = {
    relayOrigin: deps.relay.origin,
    registrationId: created.registrationId,
    manageToken: created.manageToken,
    endpoint: created.endpoint,
    token,
  };
  await deps.store.write(network, stored);
  return { kind: "registered", stored };
}

/** Revokes a registration on a relay this build no longer uses, when it still answers. */
async function retire(deps: r<PushDeps>, stored: r<StoredRegistration>) {
  try {
    await deps.relay.revoke(stored.registrationId, stored.manageToken);
  } catch (error) {
    // fetch rejects with a TypeError when the old origin (an ended tunnel) no longer answers.
    if (!(error instanceof TypeError)) throw error;
  }
}

/**
 * Keeps the network's registration current: reuse, rotate the token, or
 * register again. Each start rotates to the current token even when it is
 * unchanged, which confirms the registration is still live: the relay may
 * have revoked it since (the API revoked this device, or FCM refused the
 * token), and then the phone registers again.
 */
async function current(
  deps: r<PushDeps>,
  network: LocalConnection["network"],
  token: string,
): Promise<Registered> {
  const stored = await deps.store.read(network);
  if (stored === null) return register(deps, network, token);
  if (stored.relayOrigin !== deps.relay.origin) {
    await retire(deps, stored);
    return register(deps, network, token);
  }
  const rotated = await deps.relay.rotate(
    stored.registrationId,
    stored.manageToken,
    { platform: "fcm", token },
  );
  if (rotated.kind === "rotated") {
    if (stored.token === token) return { kind: "unchanged", stored };
    const next = { ...stored, token };
    await deps.store.write(network, next);
    return { kind: "rotated", stored: next };
  }
  // The relay revoked it (for example after FCM rejected the old token): register again.
  if (
    rotated.kind === "registration_revoked" ||
    rotated.kind === "unauthenticated"
  )
    return register(deps, network, token);
  return { kind: "not_registered", reason: rotated.kind };
}

/**
 * Makes sure this phone receives pushes for one connection (plan064 M0): its
 * FCM token is registered with the relay, the native receiver knows which
 * network the registration serves, and each linked account's source pushes
 * to the relay's endpoint. Runs at every start; repeats are cheap.
 */
export async function ensurePushRegistration(
  deps: r<PushDeps>,
  connection: r<LocalConnection>,
): Promise<PushOutcome> {
  const token = await deps.readToken();
  if (token === null) return { kind: "push_unavailable" };
  const result = await current(deps, connection.network, token);
  if (result.kind === "not_registered") return result;
  const { armed } = await deps.setRegistration({
    network: connection.network,
    registrationId: result.stored.registrationId,
  });
  const source = await deps.registerSource({
    network: connection.network,
    connectionId: connection.connectionId,
    generation: connection.generation,
    endpoint: result.stored.endpoint,
  });
  return {
    kind: result.kind,
    armed,
    sourceRegistered: source.registered,
    sourceLoggedOut: source.loggedOut,
  };
}

/**
 * Runs one registration task per network at a time, so two starts of the
 * effect never register twice: a later task waits for the earlier one and
 * then finds what it stored.
 */
export function perNetwork() {
  const tails = new Map<string, Promise<void>>();
  return <T>(network: string, task: () => Promise<T>): Promise<T> => {
    const previous = tails.get(network) ?? Promise.resolve();
    const next = previous.then(task);
    tails.set(
      network,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  };
}

/**
 * Removes a network's relay registration (M10): the native receiver forgets
 * which network it serves, the relay revokes it and the phone forgets it, so
 * an account unlinked from the network no longer wakes this phone. The native
 * record goes first, because it cannot fail on a network and it ends what a
 * push does here. Whatever the relay answers, it holds no live registration
 * for this one afterwards. A relay that cannot be reached rejects and leaves the
 * stored record, which the next link to the network reuses; the API's revoke
 * of this device ends it too. A registration made on another relay is only
 * forgotten: that relay is not this build's to reach.
 */
export async function removePushRegistration(
  deps: r<Pick<PushDeps, "relay" | "store" | "clearRegistration">>,
  network: LocalConnection["network"],
): Promise<"removed" | "none"> {
  await deps.clearRegistration({ network });
  const stored = await deps.store.read(network);
  if (stored === null) return "none";
  if (stored.relayOrigin === deps.relay.origin)
    await deps.relay.revoke(stored.registrationId, stored.manageToken);
  await deps.store.remove(network);
  return "removed";
}
