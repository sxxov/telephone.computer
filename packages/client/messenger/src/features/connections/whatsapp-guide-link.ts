import type {
  PairingGuideChange,
  ShowPairingCodeResponse,
} from "@common/contracts/native/pairing";
import {
  closedGuide,
  reduceGuide,
  type GuideEvent,
  type GuideState,
} from "./whatsapp-guide";

/** What the guide needs of the platform display (`PairingCodeDisplay`): opening the guide and hearing the window. */
interface GuideDisplay {
  start(): Promise<ShowPairingCodeResponse>;
  watch(listener: r<(change: r<PairingGuideChange>) => void>): {
    remove(): void;
  };
}

/**
 * The page's side of the guide window for one attempt (DR-04): it opens the
 * guide on the platform, keeps the slideshow's state as the window reports it
 * and as WhatsApp opens, and says when that state changes. After `close` it
 * hears nothing, and a start still on its way gives up without opening a
 * window.
 */
export class GuideLink {
  readonly #display: r<GuideDisplay>;
  readonly #changed: (guide: r<GuideState>) => void;
  #state: GuideState = closedGuide;
  #watch: { remove(): void } | null = null;
  // Counts opens, so the answer of an earlier one is ignored.
  #opens = 0;

  constructor(
    display: r<GuideDisplay>,
    changed: (guide: r<GuideState>) => void,
  ) {
    this.#display = display;
    this.#changed = changed;
  }

  /** The guide was opened and not closed since: the window's reports count. */
  get active(): boolean {
    return this.#watch !== null;
  }

  /** Starts listening to the window, ahead of the platform call that opens it. */
  open(): void {
    this.#watch?.remove();
    this.#opens += 1;
    this.#state = closedGuide;
    this.#watch = this.#display.watch((change) =>
      this.#apply({ type: "changed", change }),
    );
  }

  /** Opens the guide on the platform; the answer says where the code will be seen, or null when this guide ended first. */
  async start(): Promise<ShowPairingCodeResponse | null> {
    const opens = this.#opens;
    if (!this.active) return null;
    const started = await this.#display.start();
    if (!this.active || opens !== this.#opens) return null;
    this.#apply({ type: "answered", presentation: started.presentation });
    return started;
  }

  /** WhatsApp opened from the page: the slideshow moves on from its first step. */
  opened(): void {
    if (this.active) this.#apply({ type: "opened" });
  }

  close(): void {
    this.#watch?.remove();
    this.#watch = null;
    this.#state = closedGuide;
  }

  #apply(event: r<GuideEvent>): void {
    this.#state = reduceGuide(this.#state, event);
    this.#changed(this.#state);
  }
}
