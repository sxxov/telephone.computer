import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import type { Clock } from "@server/common/platform/clock";
import type { ControlDb } from "../client";

/** A person's display name, as the API reads and sets it (M13). */
export function createProfileQueries(control: ControlDb, clock: Clock) {
  return {
    /** The saved name, trimmed; null when the person has none (or the account is gone). */
    name: async (userId: string): Promise<string | null> => {
      const row = await control.db
        .selectFrom("user")
        .select("name")
        .where("id", "=", userId)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      // A provider's name can be longer than the contract allows; the app shows what fits.
      const name = row?.name.trim().slice(0, AUTH_NAME_MAX_LENGTH).trim() ?? "";
      return name === "" ? null : name;
    },
    /** Saves a name; false when the account is gone. The name is saved trimmed. */
    rename: (
      userId: string,
      name: string,
      signal: AbortSignal,
    ): Promise<boolean> =>
      control.withWriteRetry(async () => {
        const result = await control.db
          .updateTable("user")
          .set({
            name: name.trim(),
            updatedAt: new Date(clock.now()).toISOString(),
          })
          .where("id", "=", userId)
          .where("deleted_at", "is", null)
          .executeTakeFirst();
        return result.numUpdatedRows > 0n;
      }, signal),
  };
}
