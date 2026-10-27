import type { NativeStackNavigationOptions } from "expo-router";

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
const STEP_COUNT = ORDER.length - 1;

/**
 * Where each screen lives: route files of the nested stack `app/groups/new`,
 * which they reach through the `@/` alias, so the flow needs no flat folder.
 */
export const FLOW_ROUTES = {
  welcome: "/groups/new",
  chats: "/groups/new/chats",
  details: "/groups/new/details",
  invite: "/groups/new/invite",
  plan: "/groups/new/plan",
  plans: "/groups/new/plans",
  gift: "/groups/new/gift",
} as const;

/**
 * The link to the import gift once the Space was made (C134), in the flow's own stack: the Space it is for, and
 * `share` when its plan had no seat for the people invited, so it opens after Chats, where the owner upgrades.
 */
export function giftHref(groupId: string, share: boolean) {
  return {
    pathname: FLOW_ROUTES.gift,
    params: share ? { groupId, share: "1" } : { groupId },
  };
}

/**
 * The flow's screens as the nested stack declares them: the route file's name
 * in `app/groups/new` and its title, the bar's first frame (each page draws
 * its own as a `FlowPage`). All Plans and the import gift are no numbered
 * step; the gift, after the Space is made, has no way back (R3-09, AD0-91: "Your Gift"). The invite step has the one name the Space's own invite page has (AD0-66: `INVITE_TITLE`).
 */
export const FLOW_SCREENS = [
  { name: "index", title: "Create a Space" },
  { name: "chats", title: "Choose Chats" },
  { name: "details", title: "Space Details" },
  { name: "invite", title: "Invite People" },
  { name: "plan", title: "Your Space" },
  { name: "plans", title: "All Plans" },
  { name: "gift", title: "Your Gift", back: false },
] as const;

/** A step's place in the flow, as `FlowPage` draws it: "Step 2 of 4". */
export function stepOf(step: FlowStep): { step: number; count: number } {
  return { step: stepNumber(step), count: STEP_COUNT };
}

/** A Space's invite page (`app/groups/invite.tsx`), the flow's invite page for an existing Space (C137). */
export function spaceInviteHref(groupId: string) {
  return { pathname: "/groups/invite", params: { groupId } } as const;
}

/** The step's number on the progress bar; the welcome is step 0. */
function stepNumber(step: FlowStep): number {
  return ORDER.indexOf(step);
}

/** The route of the step after this one, or null after the last. */
export function nextRoute(step: FlowStep): string | null {
  const next = ORDER[ORDER.indexOf(step) + 1];
  return next === undefined ? null : FLOW_ROUTES[next];
}

/**
 * How the flow is presented over Chats (ui.md 3.9): a page flow that covers
 * the screen on both platforms, never a sheet (DR-15, `ea20d673`), its steps
 * pushed one after another with the system's back, and Close on the first.
 * On iOS it rises over Chats as the system's full-screen presentation; on
 * Android it slides up. The flow's own stack draws the bar, so the route
 * hides the outer one.
 */
export function flowPresentation(
  platform: "ios" | "android",
): NativeStackNavigationOptions {
  return platform === "ios"
    ? { headerShown: false, presentation: "fullScreenModal" }
    : {
        headerShown: false,
        presentation: "fullScreenModal",
        animation: "slide_from_bottom",
      };
}
