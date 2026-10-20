import type { PaidAccount } from "../groups/api";
import { couldNotReach, updateTheApp } from "../../lib/copy";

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
      return updateTheApp("search your memories");
    case "failed":
      return couldNotReach("your account");
  }
}
