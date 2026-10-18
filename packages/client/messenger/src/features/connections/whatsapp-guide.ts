import {
  PAIRING_GUIDE_STEPS,
  type PairingGuideChange,
  type ShowPairingCodeResponse,
} from "@common/contracts/native/pairing";

// The guide window's slideshow (DR-04, C137), as the pairing page sees it. On
// Android the window is a picture-in-picture slideshow of six steps: Back and
// Next in the window's own actions move it, opening WhatsApp from the page
// moves it from the first step to the second, and the Kotlin side holds the
// truth (PairingGuide.kt). This file is the page's copy of the same rules,
// kept pure: the window's own report always wins over it.

/**
 * The six steps, in the words the window shows (res/values/pairing_strings.xml
 * says the same words, and a test holds them equal). The last step shows the
 * code. `PAIRING_GUIDE_STEPS` in the contract is their count.
 */
const GUIDE_STEPS = [
  { id: "open_whatsapp", title: "Open WhatsApp" },
  { id: "profile", title: "Tap your profile icon" },
  { id: "linked_devices", title: "Tap Linked devices" },
  { id: "link_device", title: "Tap Link a device" },
  { id: "link_with_phone", title: "Tap Link with phone number instead" },
  { id: "code", title: "Type this code" },
] as const satisfies { readonly length: typeof PAIRING_GUIDE_STEPS };

export type GuideState = {
  /** The window is up, or opening: the page points to it. */
  open: boolean;
  /** The step the window shows, from 1. */
  step: number;
};

export const closedGuide: GuideState = { open: false, step: 1 };

export type GuideEvent =
  /** The platform answered the guide's start, with where it will show the code. */
  | { type: "answered"; presentation: ShowPairingCodeResponse["presentation"] }
  /** WhatsApp was opened from the page. */
  | { type: "opened" }
  /** The window reported its own state: Back or Next, or it closed. */
  | { type: "changed"; change: r<PairingGuideChange> };

/** The guide's next state for one event. */
export function reduceGuide(
  state: r<GuideState>,
  event: r<GuideEvent>,
): GuideState {
  switch (event.type) {
    case "answered":
      return { ...state, open: event.presentation === "picture_in_picture" };
    case "opened":
      // Only the first step is done by opening WhatsApp; a person already
      // further on stays where they are.
      return state.open && state.step === 1 ? { ...state, step: 2 } : state;
    case "changed":
      return { open: event.change.open, step: event.change.step };
  }
}

/** What the page says the window is at: "Step 3 of 6: Tap Linked devices". */
export function guideStatus(state: r<GuideState>): string {
  const step = GUIDE_STEPS[state.step - 1];
  return step === undefined
    ? ""
    : `Step ${String(state.step)} of ${String(PAIRING_GUIDE_STEPS)}: ${step.title}`;
}
