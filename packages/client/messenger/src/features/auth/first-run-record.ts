import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import type { FirstRunStep } from "./first-run";

// What the first run keeps on this phone (C131, target §10): the step the
// person is on and the steps behind it, so a killed app opens on the same
// screen and none of How It Works, About You, Importing, Notifications and
// First Space is skipped. The welcome is before sign-in, so it is not kept.

/** The steps a record keeps, in the order of the first run. */
const RECORDED_STEPS = [
  "how-it-works",
  "about-you",
  "link-apps",
  "importing",
  "notifications",
  "first-space",
  "done",
] as const satisfies readonly FirstRunStep[];

export type RecordedStep = (typeof RECORDED_STEPS)[number];

/** The first run of one signed-in account on this phone. */
export type FirstRunRecord = {
  readonly owner: string;
  readonly currentStep: RecordedStep;
  /** Every step before the furthest one reached, in order. */
  readonly doneSteps: readonly RecordedStep[];
  /** The About You name typed and not yet saved; "" once the person went on. */
  readonly nameDraft: string;
  /** The first run ended: the person opened the app, or went on to create a Space. */
  readonly finished: boolean;
};

const index = (step: RecordedStep): number => RECORDED_STEPS.indexOf(step);

export function isRecordedStep(value: string): value is RecordedStep {
  return (RECORDED_STEPS as readonly string[]).includes(value);
}

/** The steps stored as text: known steps only, so a step a later app version added is skipped, not trusted. */
export function parseSteps(text: string): RecordedStep[] {
  return text.split(",").filter(isRecordedStep);
}

export function joinSteps(steps: readonly RecordedStep[]): string {
  return steps.join(",");
}

/** The first run's step an onboarding route belongs to; linking an app is a branch off link-apps. */
export function stepOfSegments(
  segments: readonly string[],
): RecordedStep | null {
  const [root, page] = segments;
  if (root !== "onboarding" || page === undefined) return null;
  if (page === "whatsapp" || page === "instagram" || page === "messenger")
    return "link-apps";
  return isRecordedStep(page) ? page : null;
}

/** Whether two records say the same, so a repeat writes nothing. */
function same(a: r<FirstRunRecord>, b: r<FirstRunRecord>): boolean {
  return (
    a.owner === b.owner &&
    a.currentStep === b.currentStep &&
    a.finished === b.finished &&
    a.nameDraft === b.nameDraft &&
    joinSteps(a.doneSteps) === joinSteps(b.doneSteps)
  );
}

/**
 * The record after the person reached `step`: it is the current step, every
 * step before it is done (the steps done only grow, so going back keeps them),
 * and the name draft (the latest the person typed) goes once the person is
 * past About You, because it was saved to continue. A finished record is open
 * again (the first run started anew, after the session ended), and another
 * account's record starts over.
 * Returns `previous` itself when nothing changed.
 */
export function visited(
  previous: r<FirstRunRecord> | null,
  owner: string,
  step: RecordedStep,
  nameDraft: string,
): r<FirstRunRecord> {
  // An ended first run, or another account's, starts over.
  const base =
    previous?.owner === owner && !previous.finished ? previous : null;
  const done = RECORDED_STEPS.filter(
    (each: RecordedStep) =>
      index(each) < index(step) || base?.doneSteps.includes(each) === true,
  );
  const next = {
    owner,
    currentStep: step,
    doneSteps: done,
    nameDraft:
      index(step) > index("about-you")
        ? ""
        : nameDraft.slice(0, AUTH_NAME_MAX_LENGTH),
    finished: false,
  };
  return previous !== null && same(previous, next) ? previous : next;
}

/**
 * The record once the first run ended: every step is done. `endedAt` is the step the person left it from, kept as
 * the record's current step: "done" for a first run that ran to its last page, "first-space" for one that ended by
 * going to create a Space (see `endedWithSpace`).
 */
export function finishedRecord(
  previous: r<FirstRunRecord> | null,
  owner: string,
  endedAt: RecordedStep = "done",
): r<FirstRunRecord> {
  const next = {
    owner,
    currentStep: endedAt,
    doneSteps: RECORDED_STEPS.filter((each: RecordedStep) => each !== "done"),
    nameDraft: "",
    finished: true,
  };
  return previous !== null && same(previous, next) ? previous : next;
}

/**
 * Whether the first run of `owner` ended by going to create a Space, and nothing has said since that the person
 * saw what comes with the Space (C134's first-run notice). The record keeps that in its current step, so it
 * outlives a killed app; marking the notice seen ends the record as "done".
 */
export function endedWithSpace(
  record: r<FirstRunRecord> | null,
  owner: string,
): boolean {
  return (
    record !== null &&
    record.owner === owner &&
    record.finished &&
    record.currentStep === "first-space"
  );
}
