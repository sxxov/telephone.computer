import { folderContract, noop } from "./ui-kit.support";

// RFC §7.7: Callout, Progress, Spinner, StepProgress; and PageDots (§5.1).
const RFC = ["Callout", "PageDots", "Progress", "Spinner", "StepProgress"];

folderContract("feedback", RFC, {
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
  PageDots: { props: { count: 3, selected: 1, onChange: noop } },
  Progress: {
    props: { value: 0.4, accessibilityLabel: "Reading your chats" },
    shows: "Reading your chats",
  },
  Spinner: { props: { label: "Reading…" }, shows: "Reading…" },
  StepProgress: { props: { step: 2, count: 4 } },
});
