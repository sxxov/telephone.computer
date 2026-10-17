/** The Plans screen of an existing Space (`app/plans.tsx`), which Upgrade opens (C134). */
const CHANGE_PLAN_ROUTE = "/plans";

/** The link to a Space's Plans screen. */
export function changePlanHref(groupId: string) {
  return { pathname: CHANGE_PLAN_ROUTE, params: { groupId } } as const;
}
