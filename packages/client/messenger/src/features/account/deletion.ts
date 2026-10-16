import {
  DeleteAccount,
  DeleteAccountResult,
} from "@common/contracts/http/account";
import { ApiError, type ApiClient } from "../../api/client";
import { route } from "../../api/routes";

/** DELETE /v2/me: the account's deletion, confirmed with its password (P3-15). */
const deleteRoute = route(
  "DELETE",
  "/v2/me",
  DeleteAccount,
  DeleteAccountResult,
);

/** What deleting the account answered; `signed_out` when this phone's session had already ended. */
export type DeleteOutcome =
  "deleted" | "password_incorrect" | "too_many_attempts" | "signed_out";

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
  /** The answers the app cached for the account. */
  readonly clearCaches: () => Promise<void>;
};

/**
 * Deletes the signed-in account after the user confirmed with their password.
 * Once the server deleted it, this phone forgets its session, its installation
 * id and what the app cached. A wrong password forgets nothing. The sources
 * linked on this phone stay with the connector runtime until it unlinks them.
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
        case "existing":
          await Promise.all([
            local.forgetSession(),
            local.forgetInstallation(),
            local.clearCaches(),
          ]);
          return "deleted";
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
