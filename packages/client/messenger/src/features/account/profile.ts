import { ApiError, type ApiClient } from "../../api/client";
import { routes } from "../../api/routes";
import { SESSION_ENDED, updateTheApp } from "../../lib/copy";

/** A profile call this phone's session could not make; the API events handle it. */
class ProfileSessionError extends Error {
  readonly kind: "unauthenticated" | "upgrade_required";

  constructor(kind: ProfileSessionError["kind"]) {
    super(`Profile request ${kind}`);
    this.name = "ProfileSessionError";
    this.kind = kind;
  }
}

/** What saving the name answered: the name as the account now has it. */
export type SavedName = { readonly name: string };

/**
 * Saves the name the person goes by (`PATCH /v2/me`), the one members of a
 * Space see. The name is trimmed first, as the API trims it, and not sent
 * when the account already has it (`current`). An answer the app cannot use
 * throws.
 */
export async function saveProfileName(
  client: ApiClient,
  name: string,
  current: string | null,
  signal?: AbortSignal,
): Promise<SavedName> {
  if (name.trim() === current) return { name: name.trim() };
  const result = await client.call(
    routes.updateMe,
    { name: name.trim() },
    signal,
  );
  switch (result.kind) {
    case "response":
      // A name the API refuses is one the screen should not have allowed.
      if (result.status !== 200 || "kind" in result.body)
        throw new ApiError("invalid_request", result.status);
      return { name: result.body.name ?? name.trim() };
    case "unsupported":
      throw new ApiError("invalid_response", result.status);
    case "unauthenticated":
    case "upgrade_required":
      throw new ProfileSessionError(result.kind);
  }
}

/** A failed save, in words. */
export function profileErrorText(error: unknown): string {
  if (error instanceof ProfileSessionError)
    return error.kind === "unauthenticated"
      ? SESSION_ENDED
      : updateTheApp("save your name");
  if (error instanceof ApiError && error.code === "invalid_request")
    return "That name cannot be used. Try another.";
  return "Could not save your name. Check your connection and try again.";
}
