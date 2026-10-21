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
import { SAMPLE_PICTURE } from "../sampleImage";

const CALLOUTS: readonly (CalloutProps & { name: string })[] = [
  {
    name: "Explanation (default)",
    body: "No chats selected yet. Pick at least one to continue.",
  },
  {
    name: "Default, with a glyph",
    icon: "lock",
    body: "To make memories, messages from these chats are processed on our servers, then discarded.",
  },
  {
    name: "Info, with a title and an action",
    tone: "info",
    title: "Keep this page open",
    body: "Your chats arrive while it is open.",
    action: { label: "Learn more", onPress: NOTHING },
  },
  {
    name: "Info, asking a choice with two quiet actions",
    tone: "info",
    title: "History paused to save usage",
    body: "18,000 of 40,000 messages read this month.",
    action: { label: "Continue", onPress: NOTHING },
    secondaryAction: { label: "Keep paused", onPress: NOTHING },
  },
  {
    name: "Warning",
    tone: "warning",
    body: "Your phone is offline. New messages wait.",
  },
  {
    name: "Destructive",
    tone: "destructive",
    title: "This cannot be undone",
    body: "Deleting the Space removes it for everyone.",
  },
  {
    name: "With a demo picture (R3-06)",
    tone: "info",
    title: "Watch it work",
    body: "The call keeps going in a small window while you use other apps.",
    media: {
      source: { uri: SAMPLE_PICTURE },
      accessibilityLabel: "A call in a small window over the chats",
    },
    action: { label: "Turn it on", onPress: NOTHING },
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
  { name: "Not started", value: 0, accessibilityLabel: "Reading your chats" },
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
  { name: "Second of four", step: 2, count: 4 },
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
      <Variant name="Four pages (press a dot)">
        <PageDots {...dots} />
      </Variant>
      <Variant name="Three pages, the last shown">
        <PageDots count={3} selected={2} onChange={NOTHING} />
      </Variant>
    </Variants>
  );
}
