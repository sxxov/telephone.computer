import type { AuthProvider } from "@common/contracts/http/auth";
import type { JoinGroupResult } from "@common/contracts/http/groups";
import type { GroupItem } from "../groups/requests";
import { overPlanText } from "../groups/seats";

// The words of the Settings screen (ui.md section 3.10), in one place.

const PROVIDER_NAMES: Record<AuthProvider, string> = {
  apple: "Apple",
  google: "Google",
};

/** The providers this phone can sign in with, and so can confirm a deletion with. */
export function availableProviders(
  available: r<Record<AuthProvider, boolean>>,
): AuthProvider[] {
  return (["apple", "google"] as const).filter(
    (provider: AuthProvider) => available[provider],
  );
}

/**
 * "Signed in with Apple". The account does not say which provider signed it
 * in; where this phone can use only one, that is the one. With two possible,
 * the line says only "Signed in".
 */
export function signedInText(providers: readonly AuthProvider[]): string {
  const [only, other] = providers;
  return only !== undefined && other === undefined
    ? `Signed in with ${PROVIDER_NAMES[only]}`
    : "Signed in";
}

/** The deletion's confirm action: "Confirm with Apple". */
export function confirmWithText(provider: AuthProvider): string {
  return `Confirm with ${PROVIDER_NAMES[provider]}`;
}

/** Said when this build cannot confirm with any provider. */
export const NO_CONFIRMATION_TEXT =
  "This build cannot confirm with Apple or Google, so the account cannot be deleted here.";

/** The line under the apps: how many are linked, and where the logins are. */
export function linkedCaption(count: number): string {
  const apps =
    count === 0
      ? "No apps linked"
      : `${String(count)} ${count === 1 ? "app" : "apps"} linked`;
  return `${apps}. Your logins stay on this phone.`;
}

/** What happens to an unlinked app, in the confirmation. */
export function unlinkMessage(name: string): string {
  return `${name} is logged out, and this phone erases its chats and sign-in. Your memories stay. You can link it again, but history ${name} no longer holds is gone.`;
}

const NOTIFICATIONS_CAPTION =
  "Applies to this phone only. Your lock-screen settings still apply.";

/** The line under the preview switch: what it does, or why it did not change. */
export function previewCaption(
  state: r<{ failed: boolean; previews: boolean | undefined }>,
): string {
  if (state.failed) return "Could not change notifications on this phone.";
  return state.previews === false
    ? `${NOTIFICATIONS_CAPTION} Notifications say only how many messages came.`
    : NOTIFICATIONS_CAPTION;
}

/** The answer to joining a Space with an invitation code; "" when it worked. */
export function joinText(kind: JoinGroupResult["kind"] | undefined): string {
  switch (kind) {
    case undefined:
    case "joined":
    case "existing":
      return "";
    case "invalid_invitation":
      return "This code is not for your account, or it has expired.";
    case "capacity_exhausted":
      return "The Space service is busy. Try again shortly.";
    case "seat_limit":
      return "This Space is full. Ask its owner to make room or upgrade the plan.";
  }
}

export const SPACES_CAPTION =
  "Leaving a Space removes its shared memories from this phone.";

const ROLE_NAMES: Record<GroupItem["role"], string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

const STATUS_NAMES: Record<GroupItem["status"], string> = {
  active: "",
  provisioning: "Getting ready",
  paused: "Paused",
  expired: "Expired",
};

/**
 * "Owner · 4 members": the person's role and how many members the first page
 * of the Space's members holds (`more` when a further page exists). A Space
 * that is not active says so after the count, and the owner of one over its
 * plan's seats is told by how many (C134).
 */
export function spaceSubtitle(
  group: r<Pick<GroupItem, "role" | "status" | "overSeats">>,
  members: r<{ count: number; more: boolean }> | null,
): string {
  const parts: string[] = [ROLE_NAMES[group.role]];
  if (members !== null) {
    const count = `${String(members.count)}${members.more ? "+" : ""}`;
    parts.push(
      `${count} ${members.count === 1 && !members.more ? "member" : "members"}`,
    );
  }
  const status = STATUS_NAMES[group.status];
  if (status !== "") parts.push(status);
  const over = group.overSeats ?? 0;
  if (group.role === "owner" && over > 0) parts.push(overPlanText(over));
  return parts.join(" · ");
}

export const PRIVACY_CAPTION =
  "Deleting your account erases your memories and Space data. Your chats stay in WhatsApp, Instagram and Messenger.";
