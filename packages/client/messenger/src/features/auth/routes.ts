import type { FlowRoute } from "../../ui";

/**
 * Each page of the first run and linking, by route and title: the bar's first frame, before the page sets its own (a
 * page whose title follows its state, such as a pager or an import that finishes, replaces it). The welcome has no bar
 * at all (C137). They are screens of the app's one stack, under `onboarding/` (`useFlowScreens`).
 */
export const FIRST_RUN_ROUTES = [
  { name: "index", title: "All Your Chats", bar: "none" },
  { name: "how-it-works", title: "One Inbox" },
  { name: "about-you", title: "About You" },
  { name: "link-apps", title: "Link Your Chat Apps" },
  { name: "whatsapp", title: "Link WhatsApp" },
  { name: "instagram", title: "Link Instagram" },
  { name: "messenger", title: "Link Messenger" },
  { name: "importing", title: "Importing Chats" },
  { name: "notifications", title: "Get a Nudge" },
  { name: "first-space", title: "First Space" },
  { name: "done", title: "You're All Set" },
] as const satisfies readonly FlowRoute[];
