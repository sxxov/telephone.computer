/**
 * What a chat's source app reports it supports (ui.md 3.5). The screen shows
 * a source option only when the source reports it, so an app that has no
 * group description, no disappearing messages, no invite link, no way to
 * leave or report from here shows nothing for it.
 *
 * An action is a function the connector supplies, so a row that does
 * something exists exactly when the connector can do it.
 */
export type SourceFeatures = {
  /** The group's description. */
  readonly description?: string;
  /** The disappearing messages setting in the source's words: "Off", "24 hours". */
  readonly disappearing?: string;
  /** What the source says about encryption: "Messages are end-to-end encrypted". */
  readonly encryption?: string;
  /** Who may change the group, in the source's words. */
  readonly permissions?: string;
  /** Starts an invite link for the group, in the source app's own way. */
  readonly invite?: () => void;
  /** Leaves the group on the source. */
  readonly exit?: () => Promise<void>;
  /** Reports the group to the source. */
  readonly report?: () => Promise<void>;
};

/**
 * What the connectors report today: nothing. The native read model gives a
 * chat its title, avatar and messages and no group info, so no source option
 * shows yet (card M13 adds the group's size and settings to the read model).
 */
export const NO_SOURCE_FEATURES: SourceFeatures = {};

/**
 * Whether the source reports an option of the group settings list: who may
 * change the group, and its invite link. Disappearing messages and encryption
 * are privacy settings, shown in Privacy & Security.
 */
export function hasSettings(features: r<SourceFeatures>): boolean {
  return features.permissions !== undefined || features.invite !== undefined;
}

/** Whether the source offers Exit group or Report group. */
export function hasLeaveOptions(features: r<SourceFeatures>): boolean {
  return features.exit !== undefined || features.report !== undefined;
}

/** The two options that leave or report a group, and how far the person's use of one has got. */
export type LeaveAction = "exit" | "report";
export type LeaveState = "idle" | "pending" | "done" | "failed";

/** A mutation's status as the Exit and Report rows read it. */
export function leaveStateOf(
  status: "idle" | "pending" | "success" | "error",
): LeaveState {
  switch (status) {
    case "idle":
      return "idle";
    case "pending":
      return "pending";
    case "success":
      return "done";
    case "error":
      return "failed";
  }
}

/** What a failed Exit or Report says, under the rows; null while neither failed. */
export function leaveFailure(
  exit: LeaveState,
  report: LeaveState,
): string | null {
  if (exit === "failed") return "Couldn't leave the group. Try again.";
  if (report === "failed") return "Couldn't send the report. Try again.";
  return null;
}
