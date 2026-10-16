/** The new Space flow's screens, in order: a welcome, then four numbered steps. */
export type FlowStep = "welcome" | "chats" | "details" | "invite" | "plan";

const ORDER: readonly FlowStep[] = [
  "welcome",
  "chats",
  "details",
  "invite",
  "plan",
];

/** The steps the progress bar counts: everything after the welcome. */
export const STEP_COUNT = ORDER.length - 1;

/**
 * Where each screen lives. Flat route files under `app/groups`: the import
 * lint rule rejects the `../../../src` path a nested folder would need.
 */
export const FLOW_ROUTES = {
  welcome: "/groups/new",
  chats: "/groups/new-chats",
  details: "/groups/new-details",
  invite: "/groups/new-invite",
  plan: "/groups/new-plan",
  plans: "/groups/plans",
} as const;

/** The step's number on the progress bar; the welcome is step 0. */
export function stepNumber(step: FlowStep): number {
  return ORDER.indexOf(step);
}

/** The step after this one; null after the last. */
function nextStep(step: FlowStep): FlowStep | null {
  return ORDER[ORDER.indexOf(step) + 1] ?? null;
}

/** The step before this one; null at the welcome. */
export function previousStep(step: FlowStep): FlowStep | null {
  const index = ORDER.indexOf(step);
  return index > 0 ? (ORDER[index - 1] ?? null) : null;
}

/** The route of the step after this one, or null after the last. */
export function nextRoute(step: FlowStep): string | null {
  const next = nextStep(step);
  return next === null ? null : FLOW_ROUTES[next];
}

/** The Space routes that draw their own header: the flow and the Space screen. */
export const GROUP_SCREENS: readonly string[] = [
  "groups/new",
  "groups/new-chats",
  "groups/new-details",
  "groups/new-invite",
  "groups/new-plan",
  "groups/plans",
  "groups/[id]",
];
