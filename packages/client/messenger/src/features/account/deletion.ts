import {
  DeleteAccount,
  DeleteAccountResult,
} from "@common/contracts/http/account";
import type { AuthProvider } from "@common/contracts/http/auth";
import type { SourceNetwork } from "@common/contracts/source";
import { ApiError, type ApiClient } from "../../api/client";
import { route } from "../../api/routes";
import type { NativeSignIn } from "../../auth/providers";
import { updateTheApp } from "../../lib/copy";

/**
 * DELETE /v2/me: the account's deletion (P3-15), confirmed with a fresh
 * identity token of the provider the user signed in with (C126).
 */
const deleteRoute = route(
  "DELETE",
  "/v2/me",
  DeleteAccount,
  DeleteAccountResult,
);

/**
 * What deleting the account answered; `signed_out` when this phone's session
 * had already ended, and `deleted_unerased` when the account is gone but a step
 * of erasing this phone failed: a linked source or the app's local database.
 * `confirmation_cancelled` and `confirmation_unavailable` mean the provider's
 * prompt never produced a token, so nothing was sent.
 */
export type DeleteOutcome =
  | "deleted"
  | "deleted_unerased"
  | "confirmation_refused"
  | "confirmation_cancelled"
  | "confirmation_unavailable"
  | "too_many_attempts"
  | "signed_out";

/** The provider's fresh identity token that confirms the deletion, with the nonce it carries. */
type DeleteConfirmation = {
  readonly provider: AuthProvider;
  readonly idToken: string;
  readonly nonce: string;
};

/** A deletion this phone's session could not make because the app is too old; the API events handle it. */
class DeletionUpgradeError extends Error {
  constructor() {
    super("Account deletion needs a newer app");
    this.name = "DeletionUpgradeError";
  }
}

/** What this phone forgets once the account is deleted. */
export type LocalForgetting = {
  /** Its session, as signing out forgets it. */
  readonly forgetSession: () => Promise<void>;
  /** Its installation id: the account and its devices are gone, so the next sign-in registers anew. */
  readonly forgetInstallation: () => Promise<void>;
  /**
   * The app's local database: drafts, local filters and the change feed's
   * cursors (M10). True when its file is gone; a failure is reported and
   * answers false.
   */
  readonly eraseDatabase: () => Promise<boolean>;
  /** The answers the app cached for the account. */
  readonly clearCaches: () => Promise<void>;
  /**
   * Every linked source account and the local database of each network (M10):
   * the sessions, keys and messages the connector runtime keeps on the phone.
   * Answers the networks it could not erase, empty when all are gone.
   */
  readonly eraseConnectors: () => Promise<readonly SourceNetwork[]>;
};

/**
 * Deletes the signed-in account after the user confirmed with their provider.
 * Once the server deleted it, this phone forgets its session and installation
 * id, the connector runtime logs every linked source out and erases its
 * sessions, keys and local database, the app's own local database is deleted,
 * and what the app cached is dropped (M10). A failed step does not stop the
 * others. A refused confirmation forgets and erases nothing.
 */
async function deleteAccount(
  client: ApiClient,
  confirmation: r<DeleteConfirmation>,
  local: r<LocalForgetting>,
): Promise<DeleteOutcome> {
  const result = await client.call(deleteRoute, confirmation);
  switch (result.kind) {
    case "response":
      switch (result.body.kind) {
        case "confirmation_refused":
        case "too_many_attempts":
          return result.body.kind;
        case "unauthenticated":
          return "signed_out";
        case "deleted":
        case "existing": {
          await Promise.all([
            local.forgetSession(),
            local.forgetInstallation(),
          ]);
          const unerased = await local.eraseConnectors();
          const databaseErased = await local.eraseDatabase();
          // Last, so what the screens read again is read from the erased phone.
          await local.clearCaches();
          return unerased.length === 0 && databaseErased
            ? "deleted"
            : "deleted_unerased";
        }
      }
      break;
    case "unsupported":
      throw new ApiError("invalid_response", result.status);
    case "unauthenticated":
      return "signed_out";
    case "upgrade_required":
      throw new DeletionUpgradeError();
  }
}

/**
 * Asks the provider the user taps to confirm again with a fresh identity token
 * (a new nonce each time), then deletes the account with it. A cancelled prompt
 * sends nothing.
 */
export async function confirmAndDeleteAccount(
  client: ApiClient,
  provider: AuthProvider,
  nativeSignIn: NativeSignIn,
  local: r<LocalForgetting>,
): Promise<DeleteOutcome> {
  const native = await nativeSignIn(provider);
  switch (native.kind) {
    case "cancelled":
      return "confirmation_cancelled";
    case "unavailable":
      return "confirmation_unavailable";
    case "token":
      return deleteAccount(
        client,
        { provider, idToken: native.token, nonce: native.nonce },
        local,
      );
  }
}

/** The confirmation's title before the account is deleted. */
export const DELETION_TITLE = "Delete account?";

/**
 * What the deletion erases, and that it cannot be undone, in the confirmation.
 * The confirmation shows `deletionMessage`, read as it opens (P3-22), which
 * starts with this.
 *
 * @public Read by the deletion tests.
 */
export const DELETION_MESSAGE =
  "Your account and the memories you own will be erased. This can't be undone.";

/** The confirmation's message: what is erased, then what the person's store subscriptions need (P3-22), when anything. */
export function deletionMessage(subscriptionNote: string): string {
  return subscriptionNote === ""
    ? DELETION_MESSAGE
    : `${DELETION_MESSAGE}\n\n${subscriptionNote}`;
}

/** The answer to a deletion, in words; "" when it went through. */
export function deletionText(outcome: DeleteOutcome | undefined): string {
  switch (outcome) {
    case undefined:
    case "deleted":
      return "";
    case "deleted_unerased":
      return "Your account is deleted, but not everything it left on this phone could be erased: linked chats, drafts or filters. Clear this app's data in your phone's settings to remove them.";
    case "confirmation_refused":
      return "That sign-in was not the account you signed in with, or it was too old. Nothing was deleted. Confirm with the provider you signed in with.";
    case "confirmation_cancelled":
      return "Not confirmed. Nothing was deleted.";
    case "confirmation_unavailable":
      return "That sign-in is not available on this phone. Nothing was deleted.";
    case "too_many_attempts":
      return "Too many refused confirmations. Nothing was deleted. Try again later.";
    case "signed_out":
      return "Your session ended. Sign in again to delete your account.";
  }
}

/** A failed deletion request, in words. */
export function deletionErrorText(error: unknown): string {
  if (error instanceof DeletionUpgradeError)
    return updateTheApp("delete your account");
  if (error instanceof ApiError && error.code === "invalid_request")
    return "That sign-in could not be used to confirm. Nothing was deleted. Try again.";
  return "Could not reach the account service. Nothing was deleted. Try again.";
}
