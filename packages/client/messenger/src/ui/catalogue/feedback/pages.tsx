import { useState } from "react";
import {
  Callout,
  PageDots,
  Progress,
  Spinner,
  StepProgress,
  type CalloutProps,
  type PageDotsProps,
  type ProgressProps,
  type SpinnerProps,
  type StepProgressProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

const CALLOUTS: readonly (CalloutProps & { name: string })[] = [
  {
    name: "Explanation",
    body: "Your chats stay on this phone; the app reads them here.",
  },
  {
    name: "Info, with a title and an action",
    tone: "info",
    icon: "info",
    title: "Keep this page open",
    body: "Your chats arrive while it is open.",
    action: { label: "Learn more", onPress: NOTHING },
  },
  {
    name: "Warning",
    tone: "warning",
    icon: "warning",
    body: "Your phone is offline. New messages wait.",
  },
  {
    name: "Destructive",
    tone: "destructive",
    icon: "trash",
    title: "This cannot be undone",
    body: "Deleting the Space removes it for everyone.",
  },
];

export function CalloutPage() {
  return (
    <Variants>
      {CALLOUTS.map(({ name, ...callout }) => (
        <Variant key={name} name={name}>
          <Callout {...callout} />
        </Variant>
      ))}
    </Variants>
  );
}

const PROGRESS: readonly (ProgressProps & { name: string })[] = [
  { name: "Part done", value: 0.4, accessibilityLabel: "Reading your chats" },
  { name: "Done", value: 1, accessibilityLabel: "Read" },
  { name: "Cannot be told", value: null, accessibilityLabel: "Starting" },
];

export function ProgressPage() {
  return (
    <Variants>
      {PROGRESS.map(({ name, ...progress }) => (
        <Variant key={name} name={name}>
          <Progress {...progress} />
        </Variant>
      ))}
    </Variants>
  );
}

const SPINNERS: readonly (SpinnerProps & { name: string })[] = [
  { name: "Small, beside words (default)", label: "Reading…" },
  { name: "Large, alone", size: "large", label: "Reading your chats" },
];

export function SpinnerPage() {
  return (
    <Variants>
      {SPINNERS.map(({ name, ...spinner }) => (
        <Variant key={name} name={name}>
          <Spinner {...spinner} />
        </Variant>
      ))}
    </Variants>
  );
}

const STEPS: readonly (StepProgressProps & { name: string })[] = [
  { name: "First of three", step: 1, count: 3 },
  { name: "Last of three", step: 3, count: 3 },
];

export function StepProgressPage() {
  return (
    <Variants>
      {STEPS.map(({ name, ...steps }) => (
        <Variant key={name} name={name}>
          <StepProgress {...steps} />
        </Variant>
      ))}
    </Variants>
  );
}

export function PageDotsPage() {
  const [page, setPage] = useState(0);
  const dots: PageDotsProps = { count: 4, selected: page, onChange: setPage };
  return (
    <Variants>
      <Variant name="Four pages">
        <PageDots {...dots} />
      </Variant>
    </Variants>
  );
}
