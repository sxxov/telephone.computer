import { ApiError } from "../../api/client";
import type { PaidAccount } from "./api";
import type { CreationOutcome } from "./creation";
import { GroupSessionError } from "./requests";

/** Why paid groups cannot be shown, in words. */
export function accountText(kind: Exclude<PaidAccount["kind"], "ready">) {
  switch (kind) {
    case "unconfigured":
      return "Paid groups are not set up in this build.";
    case "checking":
      return "Checking your account…";
    case "signed_out":
      return "Sign in under Account to use paid groups.";
    case "upgrade_required":
      return "Update the app to use paid groups.";
    case "failed":
      return "Could not reach your account. Try again.";
  }
}

/** A failed group request, in words. */
export function errorText(error: unknown): string {
  if (error instanceof GroupSessionError)
    return error.kind === "unauthenticated"
      ? "Your session ended. Sign in again."
      : "Update the app to use paid groups.";
  if (error instanceof ApiError && error.code === "invalid_request")
    return "Check what you entered and try again.";
  if (error instanceof ApiError && error.status === 503)
    return "The group service is busy. Try again shortly.";
  return "Could not reach the group service. Try again.";
}

/** The answer to a selection change, in words; "" when it was applied. */
export function changeText(
  kind:
    | "changed"
    | "existing"
    | "not_authorized"
    | "unknown_chat"
    | "conflict"
    | "device_revoked"
    | "session_bound_to_other_device",
): string {
  switch (kind) {
    case "changed":
    case "existing":
      return "";
    case "not_authorized":
      return "You can no longer change this group.";
    case "unknown_chat":
      return "The group service does not know this chat yet. Try again later.";
    case "conflict":
      return "This group changed on another device. Check it and try again.";
    case "device_revoked":
      return "This phone was removed from your account. Sign in again to share its chats.";
    case "session_bound_to_other_device":
      return "This sign-in belongs to another installation. Sign in again to share chats from this phone.";
  }
}

/** The question asked before the owner deletes a paid group. */
export function deleteQuestion(name: string): string {
  return `Delete “${name}” for every member? They lose its shared memories and suggestions. Everyone's own memories stay.`;
}

/** The answer to deleting a group, in words; "" when it is gone. */
export function deleteText(
  kind: "deleted" | "existing" | "not_authorized" | undefined,
): string {
  return kind === "not_authorized"
    ? "Only the group's owner can delete it."
    : "";
}

/** The answer to a member change, in words; "" when it was applied. */
export function memberChangeText(
  kind: "changed" | "existing" | "not_authorized",
): string {
  return kind === "not_authorized"
    ? "You cannot change this member. The group may have changed; check it and try again."
    : "";
}

export function creationText(outcome: r<CreationOutcome>): string {
  switch (outcome.kind) {
    case "created":
      return "";
    case "entitlement_required":
      return "A paid group needs a pilot grant on this account.";
    case "operation_conflict":
      return "This group could not be created. Choose a name and try again.";
    case "capacity_exhausted":
      return "The group service is busy. Try again shortly.";
  }
}
