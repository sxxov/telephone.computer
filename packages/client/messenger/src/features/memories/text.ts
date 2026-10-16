import type { PaidAccount } from "../groups/api";

/** Why memories cannot be read or searched, in words. */
export function memoriesUnavailableText(
  kind: Exclude<PaidAccount["kind"], "ready">,
): string {
  switch (kind) {
    case "unconfigured":
      return "Memories are not set up in this build.";
    case "checking":
      return "Checking your account…";
    case "signed_out":
      return "Sign in under Settings to search your memories.";
    case "upgrade_required":
      return "Update the app to search your memories.";
    case "failed":
      return "Could not reach your account. Try again.";
  }
}
