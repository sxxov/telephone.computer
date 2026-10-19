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
export const STEP_COUNT = ORDER.length - 1;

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
 * in `app/groups/new`, the native bar's title (the large title), and whether
 * the page is a native form, which scrolls itself below an opaque bar rather
 * than under a transparent one. All Plans and the import gift are no numbered
 * step.
 */
export const FLOW_SCREENS = [
  { name: "index", title: "Create a Space", form: false, grouped: false },
  // The chooser stays on the plain page: M3's docked search bar is surfaceContainerHigh, which would not show on
  // the grouped page's surfaceContainer.
  { name: "chats", title: "Choose Chats", form: false, grouped: false },
  { name: "details", title: "Space Details", form: true, grouped: false },
  { name: "invite", title: "Invite Members", form: true, grouped: true },
  { name: "plan", title: "Your Space", form: true, grouped: true },
  { name: "plans", title: "All Plans", form: true, grouped: true },
  { name: "gift", title: "Welcome Gift", form: false, grouped: false },
] as const;

/** A Space's invite page (`app/groups/invite.tsx`), the flow's invite page for an existing Space (C137). */
export function spaceInviteHref(groupId: string) {
  return { pathname: "/groups/invite", params: { groupId } } as const;
}

/** The step's number on the progress bar; the welcome is step 0. */
export function stepNumber(step: FlowStep): number {
  return ORDER.indexOf(step);
}

/** "Step 2 of 4": where the person is, under the screen's title. */
export function stepLabel(step: FlowStep): string {
  return `Step ${String(stepNumber(step))} of ${String(STEP_COUNT)}`;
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
