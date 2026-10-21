import { FlowStack } from "../../src/ui";

/**
 * Each page's title as its route declares it: the bar's first frame, before
 * the page sets its own (a page whose title follows its state, such as a
 * pager or an import that finishes, replaces it). The welcome has no bar at
 * all (C137).
 */
const ROUTES = [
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
] as const;

/** The first run's stack: the platform's own bar on every page but the welcome (C132). */
export default function OnboardingLayout() {
  return <FlowStack routes={ROUTES} />;
}
