import type {
  ChatPermissions,
  ReadChatFeaturesResponse,
} from "@common/contracts/native/chat-features";
import type { SourceFeatures } from "./source-features";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(count: number, unit: string): string {
  return `${String(count)} ${unit}${count === 1 ? "" : "s"}`;
}

/**
 * The disappearing-messages timer in the words the sources use: "Off", then
 * "24 hours", "7 days", "90 days", or whatever whole number of days, hours
 * or minutes the source set.
 */
function disappearingText(timerMs: number): string {
  if (timerMs <= 0) return "Off";
  if (timerMs === DAY) return "24 hours";
  if (timerMs % DAY === 0) return plural(timerMs / DAY, "day");
  if (timerMs % HOUR === 0) return plural(timerMs / HOUR, "hour");
  return plural(Math.max(1, Math.round(timerMs / MINUTE)), "minute");
}

/** What the group's permissions say, in a sentence or two. */
function permissionsText(permissions: r<ChatPermissions>): string {
  const parts = [
    permissions.editInfo === "admins"
      ? "Only admins can edit this group's info."
      : "Every member can edit this group's info.",
  ];
  if (permissions.send === "admins")
    parts.push("Only admins can send messages.");
  if (permissions.role === "admin") parts.push("You are an admin.");
  return parts.join(" ");
}

/** The line the Encryption row shows. */
const ENCRYPTION_TEXT = "Messages are end-to-end encrypted";

/** What the group settings' rows do on the source: ask for the invite link and leave. */
export type FeatureActions = {
  readonly invite: () => void;
  readonly exit: () => Promise<void>;
};

/**
 * The source features a chat's screen shows, from what the connector reported
 * for it: an option the connector did not report is left out, and so is its
 * row (`report` is never reported, since no connector can report a group).
 */
export function sourceFeaturesOf(
  features: r<ReadChatFeaturesResponse>,
  actions: r<FeatureActions>,
): SourceFeatures {
  return {
    ...(features.description === null
      ? {}
      : { description: features.description }),
    ...(features.disappearing === null
      ? {}
      : { disappearing: disappearingText(features.disappearing.timerMs) }),
    ...(features.encryption === null ? {} : { encryption: ENCRYPTION_TEXT }),
    ...(features.permissions === null
      ? {}
      : { permissions: permissionsText(features.permissions) }),
    ...(features.invite ? { invite: actions.invite } : {}),
    ...(features.leave ? { exit: actions.exit } : {}),
  };
}
