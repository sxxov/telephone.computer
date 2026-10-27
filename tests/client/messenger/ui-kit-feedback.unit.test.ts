import { folderContract, noop } from "./ui-kit.support";

// RFC §7.7: Callout, Progress, Spinner, StepProgress; and PageDots (§5.1).
// The loading convention (OWN-6): Loader, Reveal and Shimmer, with the Skeleton namespace (Line, Circle, Block).
const RFC = [
  "Callout",
  "Loader",
  "PageDots",
  "Progress",
  "Reveal",
  "Shimmer",
  "Spinner",
  "StepProgress",
];

folderContract(
  "feedback",
  RFC,
  {
    Callout: {
      props: {
        tone: "info",
        icon: "info",
        title: "Keep this page open",
        body: "Your chats arrive while it is open.",
        action: { label: "Learn more", onPress: noop },
      },
      shows: "Keep this page open",
    },
    Loader: { props: { busy: true, label: "Reading…" } },
    PageDots: { props: { count: 3, selected: 1, onChange: noop } },
    Progress: {
      props: { value: 0.4, accessibilityLabel: "Reading your chats" },
      shows: "Reading your chats",
    },
    Reveal: {
      props: { ready: true, skeleton: "Waiting", children: "Arrived" },
      shows: "Arrived",
    },
    Shimmer: { props: { children: "Placeholders" }, shows: "Placeholders" },
    Spinner: { props: { label: "Reading…" }, shows: "Reading…" },
    StepProgress: { props: { step: 2, count: 4 } },
  },
  ["Skeleton"],
);
