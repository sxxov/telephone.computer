import { ApiError } from "../../api/client";
import type { PaidAccount } from "./api";
import { CreationTimeout, type CreationOutcome } from "./creation";
import { GroupSessionError } from "./requests";
import type { CreateSpaceResult } from "./space-creation";

/** Why Spaces cannot be shown, in words. */
export function accountText(kind: Exclude<PaidAccount["kind"], "ready">) {
  switch (kind) {
    case "unconfigured":
      return "Spaces are not set up in this build.";
    case "checking":
      return "Checking your account…";
    case "signed_out":
      return "Sign in to use Spaces.";
    case "upgrade_required":
      return "Update the app to use Spaces.";
    case "failed":
      return "Could not reach your account. Try again.";
  }
}

/** A failed Space request, in words. */
export function errorText(error: unknown): string {
  if (error instanceof CreationTimeout)
    return "Creating your Space is taking longer than it should. Check your connection and try again: nothing is repeated.";
  if (error instanceof GroupSessionError)
    return error.kind === "unauthenticated"
      ? "Your session ended. Sign in again."
      : "Update the app to use Spaces.";
  if (error instanceof ApiError && error.code === "invalid_request")
    return "Check what you entered and try again.";
  if (error instanceof ApiError && error.status === 503)
    return "The Space service is busy. Try again shortly.";
  return "Could not reach the Space service. Try again.";
}

/** The answer to a selection change, in words; "" when it was applied. */
export function changeText(
  kind:
    | "changed"
    | "existing"
    | "not_authorized"
    | "unknown_chat"
    | "conflict"
    | "device_not_registered",
): string {
  switch (kind) {
    case "changed":
    case "existing":
      return "";
    case "not_authorized":
      return "You can no longer change this Space.";
    case "unknown_chat":
      return "The Space service does not know this chat yet. Try again later.";
    case "conflict":
      return "This Space changed on another device. Check it and try again.";
    case "device_not_registered":
      return "This phone is still being set up. Try again in a moment.";
  }
}

/** The question asked before the owner deletes a Space. */
export function deleteQuestion(name: string): string {
  return `Delete “${name}” for every member? They lose its shared memories and suggestions. Everyone's own memories stay.`;
}

/** The answer to deleting a Space, in words; "" when it is gone. */
export function deleteText(
  kind: "deleted" | "existing" | "not_authorized" | undefined,
): string {
  return kind === "not_authorized"
    ? "Only the Space's owner can delete it."
    : "";
}

const UPGRADE_FOR_SEATS = "Upgrade the plan or remove a member to add people.";

/** The answer to inviting someone by email, in words; "" when the invitation was made. */
export function inviteAnswerText(
  kind: "invited" | "not_authorized" | "seat_limit" | undefined,
): string {
  switch (kind) {
    case undefined:
    case "invited":
      return "";
    case "not_authorized":
      return "You cannot invite people to this Space.";
    case "seat_limit":
      return `This Space has used all the seats on its plan. ${UPGRADE_FOR_SEATS}`;
  }
}

/** The answer to a member change, in words; "" when it was applied. */
export function memberChangeText(
  kind: "changed" | "existing" | "not_authorized",
): string {
  return kind === "not_authorized"
    ? "You cannot change this member. The Space may have changed; check it and try again."
    : "";
}

function creationText(outcome: r<CreationOutcome>): string {
  switch (outcome.kind) {
    case "created":
      return "";
    case "entitlement_required":
      return "A Space needs an active subscription on this account.";
    case "operation_conflict":
      return "This Space could not be created. Choose a name and try again.";
    case "capacity_exhausted":
      return "The Space service is busy. Try again shortly.";
    case "unknown_chat":
    case "device_not_registered":
      return changeText(outcome.kind);
  }
}

/** What a try at creating a Space says, in words; "" when it is made. */
export function spaceResultText(result: r<CreateSpaceResult>): string {
  switch (result.kind) {
    case "created":
      return "";
    case "create_failed":
      return creationText({ kind: result.outcome });
    case "select_failed":
      return `${changeText(result.outcome)} Your Space was made: try again to finish.`;
    case "icon_failed":
      return "Could not set the Space's icon. Your Space was made: try again to finish.";
    case "invite_failed":
      return result.reason === "seat_limit"
        ? `Your Space was made, but its plan has no seat for ${result.email}. ${UPGRADE_FOR_SEATS}`
        : `Could not invite ${result.email}. Your Space was made: try again to finish.`;
    case "link_failed":
      return result.reason === "seat_limit"
        ? `Your Space was made, but its plan has no seat for an invite link. ${UPGRADE_FOR_SEATS}`
        : "Could not make the invite link. Your Space was made: try again to finish.";
  }
}
