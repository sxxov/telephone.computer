import type { GroupItem } from "../groups/requests";
import type { FactReport } from "./setup-report";

/**
 * The checklist's "Space active" fact from the account's usable Spaces (those
 * active or being set up): done when one is active; working while one is being
 * set up; the person's to fix (create one) once the whole list was read and
 * holds none. Null while that is not known yet.
 */
export function spaceFact(
  groups: readonly r<Pick<GroupItem, "status">>[],
  settled: boolean,
): FactReport | null {
  const active = groups.filter(
    (group: r<Pick<GroupItem, "status">>) => group.status === "active",
  ).length;
  if (active > 0)
    return {
      fact: "space_active",
      state: "done",
      code: null,
      counts: [{ name: "spaces", value: active }],
    };
  if (groups.length > 0)
    return {
      fact: "space_active",
      state: "working",
      code: "space_provisioning",
      counts: [],
    };
  return settled
    ? {
        fact: "space_active",
        state: "needs_user",
        code: "create_space",
        counts: [],
      }
    : null;
}
