import type { BottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";

/** What the model of a native scroll view shows: where it is and what it holds. */
export type ScrollViewState = {
  /** The scroll offset from the top. */
  y: number;
  /** The visible height. */
  height: number;
  /** The content's height. */
  content: number;
  /** The keyboard's padding below the content, which the view can scroll past the content by. */
  padding: number;
  /** The room the system's automatic content inset adds below the content (iOS's home indicator): the same. */
  automatic: number;
};

type Delivery =
  | { kind: "layout"; height: number }
  | { kind: "content"; content: number }
  | { kind: "scroll"; at: ScrollViewState };

/** An event for the anchor; a layout event waits for its change to mount. */
type Queued = { delivery: r<Delivery>; mounted: boolean };

/**
 * A native scroll view under a bottom anchor, as React Native drives it. A
 * change of layout is committed first: its event is queued at once, and the
 * native view takes the change a moment later (`mounted`), clamping the
 * offset. The view's scroll events carry the numbers it had when it sent
 * them, so one sent before a later change reaches the anchor after that
 * change's layout event. The anchor's commands run on the native side later
 * still, and a scroll to the end is worked out by the view as it runs.
 *
 * `settle` runs everything pending in the order that is usual: mounts, then
 * events, then commands. `step` runs one pending thing, chosen by `pick`, to
 * explore other orders.
 */
export class ScrollViewModel {
  readonly view: ScrollViewState;
  /** The anchor's commands so far: "end" or "offset <y>". */
  readonly log: string[] = [];
  private readonly anchor: BottomAnchor;
  private readonly carriesPadding: boolean;
  private readonly events: Queued[] = [];
  private readonly mounts: (() => void)[] = [];
  private readonly commands: (() => void)[] = [];

  constructor(
    anchor: BottomAnchor,
    start: r<{
      height: number;
      content: number;
      y?: number;
      padding?: number;
      automatic?: number;
      /** Android's scroll events do not carry the padding they were sent with; iOS's do (the default). */
      events?: "ios" | "android";
    }>,
  ) {
    this.anchor = anchor;
    this.view = {
      height: start.height,
      content: start.content,
      y: start.y ?? 0,
      padding: start.padding ?? 0,
      automatic: start.automatic ?? 0,
    };
    this.carriesPadding = start.events !== "android";
    anchor.setAutomatic(this.view.automatic);
    anchor.setPadding(this.view.padding);
    anchor.attach({
      scrollToOffset: (params: r<{ offset: number; animated: boolean }>) => {
        this.command(`offset ${params.offset}`, params.animated, params.offset);
      },
      // Row placement (the reply sheet's lift) is not modelled by this fake; the call is recorded only.
      scrollToIndex: (params: r<{ index: number; animated: boolean }>) => {
        this.command(`index ${params.index}`, params.animated, this.view.y);
      },
      getNativeScrollRef: () => ({
        scrollToEnd: (params: r<{ animated: boolean }>) => {
          this.command("end", params.animated, Number.POSITIVE_INFINITY);
        },
      }),
      // No row layouts: a hold falls back to `scrollToIndex`, recorded above.
      getLayout: () => undefined,
      getFirstItemOffset: () => 0,
    });
    // The list's first layout, as it reaches the anchor before anything moves.
    this.deliver({ kind: "layout", height: this.view.height });
    this.deliver({ kind: "content", content: this.view.content });
    this.deliver({ kind: "scroll", at: { ...this.view } });
  }

  /** The viewport changes height (the keyboard, the composer). */
  resize(height: number): void {
    this.commit({ kind: "layout", height }, () => {
      this.view.height = height;
    });
  }

  /** The content changes height (a message, a send's record). */
  grow(content: number): void {
    this.commit({ kind: "content", content }, () => {
      this.view.content = content;
    });
  }

  /**
   * The keyboard's padding changes (keyboard-controller sets it, and moves the
   * offset by as much, whether the list is at its end or scrolled up: its
   * "always" lift). The anchor is told the new padding, which may reach it
   * before or after the view's scroll event.
   */
  lift(padding: number): void {
    const moved = this.view.y + padding - this.view.padding;
    this.view.padding = padding;
    this.anchor.setPadding(padding);
    this.moveTo(moved);
  }

  /** The reader moves the list: a drag begins first, and the list stops being held at its end. */
  drag(y: number): void {
    this.anchor.unpin();
    this.moveTo(y);
  }

  /** The timeline tells the anchor the list has settled. */
  unpinned(): void {
    this.anchor.unpin();
  }

  /** The system moves the list's offset with no touch of the reader's (iOS corrects it when the bar's inset arrives). */
  system(y: number): void {
    this.moveTo(y);
  }

  /** A scroll event the view sent earlier, reaching the anchor now. */
  late(at: r<ScrollViewState>): void {
    this.events.push({
      delivery: { kind: "scroll", at: { ...at } },
      mounted: true,
    });
  }

  /** Whether the list shows the end of its content. */
  atEnd(): boolean {
    return this.view.y === this.maxY();
  }

  /** Runs one pending thing, chosen by `pick`; false when nothing is pending. */
  step(pick: (count: number) => number): boolean {
    const options = this.pending();
    if (options.length === 0) return false;
    options[pick(options.length)]?.();
    return true;
  }

  /** Runs everything pending in the usual order. */
  settle(): void {
    for (
      let options = this.pending();
      options.length > 0;
      options = this.pending()
    )
      options[0]?.();
  }

  private maxY(): number {
    return Math.max(
      0,
      this.view.content +
        this.view.automatic +
        this.view.padding -
        this.view.height,
    );
  }

  private moveTo(y: number): void {
    const next = Math.min(Math.max(0, y), this.maxY());
    if (next === this.view.y) return;
    this.view.y = next;
    this.events.push({
      delivery: { kind: "scroll", at: { ...this.view } },
      mounted: true,
    });
  }

  private command(name: string, animated: boolean, y: number): void {
    if (animated) throw new Error("the anchor never animates");
    this.log.push(name);
    this.commands.push(() => this.moveTo(y));
  }

  private commit(delivery: r<Delivery>, change: () => void): void {
    const queued: Queued = { delivery, mounted: false };
    this.events.push(queued);
    this.mounts.push(() => {
      change();
      queued.mounted = true;
      this.moveTo(this.view.y);
    });
  }

  private deliver(delivery: r<Delivery>): void {
    if (delivery.kind === "layout")
      this.anchor.onLayout({
        nativeEvent: { layout: { height: delivery.height } },
      });
    else if (delivery.kind === "content")
      this.anchor.onContentSizeChange(390, delivery.content);
    else
      this.anchor.onScroll({
        nativeEvent: {
          contentOffset: { y: delivery.at.y },
          ...(this.carriesPadding
            ? { contentInset: { bottom: delivery.at.padding } }
            : {}),
          contentSize: { height: delivery.at.content },
          layoutMeasurement: { height: delivery.at.height },
        },
      });
  }

  private pending(): (() => void)[] {
    const options: (() => void)[] = [];
    if (this.mounts.length > 0)
      options.push(() => {
        this.mounts.shift()?.();
      });
    if (this.events[0]?.mounted === true)
      options.push(() => {
        const next = this.events.shift();
        if (next !== undefined) this.deliver(next.delivery);
      });
    if (this.commands.length > 0)
      options.push(() => {
        this.commands.shift()?.();
      });
    return options;
  }
}
