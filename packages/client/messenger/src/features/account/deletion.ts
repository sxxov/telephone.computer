import {
  DeleteAccount,
  DeleteAccountResult,
} from "@common/contracts/http/account";
import type { SourceNetwork } from "@common/contracts/source";
import { ApiError, type ApiClient } from "../../api/client";
import { route } from "../../api/routes";

/** DELETE /v2/me: the account's deletion, confirmed with its password (P3-15). */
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
 */
export type DeleteOutcome =
  | "deleted"
  | "deleted_unerased"
  | "password_incorrect"
  | "too_many_attempts"
  | "signed_out";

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
 * Deletes the signed-in account after the user confirmed with their password.
 * Once the server deleted it, this phone forgets its session and installation
 * id, the connector runtime logs every linked source out and erases its
 * sessions, keys and local database, the app's own local database is deleted,
 * and what the app cached is dropped (M10). A failed step does not stop the
 * others. A wrong password forgets and erases nothing.
 */
export async function deleteAccount(
  client: ApiClient,
  password: string,
  local: r<LocalForgetting>,
): Promise<DeleteOutcome> {
  const result = await client.call(deleteRoute, { password });
  switch (result.kind) {
    case "response":
      switch (result.body.kind) {
        case "password_incorrect":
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

/** The question asked before the account is deleted: what is erased, and that it cannot be undone. */
export function deletionQuestion(): string {
  return "Delete your account? Every phone is signed out. Your memories, suggestions and account data are erased from our servers, and the paid groups you own are deleted for all their members. You leave the groups you joined, and everyone else keeps their own memories. This cannot be undone.";
}

/** The answer to a deletion, in words; "" when it went through. */
export function deletionText(outcome: DeleteOutcome | undefined): string {
  switch (outcome) {
    case undefined:
    case "deleted":
      return "";
    case "deleted_unerased":
      return "Your account is deleted, but not everything it left on this phone could be erased: linked chats, drafts or filters. Clear this app's data in your phone's settings to remove them.";
    case "password_incorrect":
      return "That is not your password. Nothing was deleted.";
    case "too_many_attempts":
      return "Too many wrong passwords. Nothing was deleted. Try again later.";
    case "signed_out":
      return "Your session ended. Sign in again to delete your account.";
  }
}

/** A failed deletion request, in words. */
export function deletionErrorText(error: unknown): string {
  if (error instanceof DeletionUpgradeError)
    return "Update the app to delete your account.";
  if (error instanceof ApiError && error.code === "invalid_request")
    return "Enter your password to delete your account.";
  return "Could not reach the account service. Nothing was deleted. Try again.";
}
