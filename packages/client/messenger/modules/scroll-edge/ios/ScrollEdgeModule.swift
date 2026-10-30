import ExpoModulesCore
import UIKit

/**
 * A container for the controls that float over the bottom of a page (UL-38, AD0-104). iOS 26 fades
 * what scrolls under its bars into the page through a scroll edge effect, and a scroll view takes
 * that effect from any container of floating views that carries a `UIScrollEdgeElementContainerInteraction`
 * pointing at it. Without it the page's rows and letters ran straight through and under the bottom
 * action. The scroll view is the page's own: the largest one beside the container that its frame overlaps.
 *
 * With `edge` "top" the container is a mark at the top of the page, not a holder of controls: it gives the
 * page's scroll view the soft top edge effect under the bar (AD0-51). The bar's own `automatic` style drew
 * a lighter band with a hard edge and a divider where the page runs under it. The mark also keeps the bar's large
 * title showing while the page rests at its top, which a page pushed over an inline bar lost (AD1-17). And the
 * soft effect is drawn only while content has passed under the bar: a page whose scroll view starts under the bar
 * (the app pads its own blocks below the large title, so the system sees content under the bar at rest) drew it at
 * rest over its large title, its search pills and its first block, and a page that does not scroll never has any
 * content to show under the bar (AD5-1).
 *
 * With `flipped` the page's scroll view is an inverted list (the conversation's, newest message at the bottom): React
 * Native draws it with its own transform turned upside down, so the scroll view's UIKit bottom edge is the screen's top
 * and its UIKit top edge the screen's bottom. A mark at the page's top then shapes the scroll view's bottom edge effect,
 * and a container of controls at the page's bottom its top edge effect, and the page rests, with nothing under the bar,
 * at the end of its content (the oldest message), not at offset zero (C147, AD W3-TIMELINE-7).
 */
public final class ScrollEdgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ScrollEdge")

    View(ScrollEdgeView.self) {
      Prop("edge") { (view: ScrollEdgeView, edge: String) in
        view.edge = edge
      }

      // How the page's scroll view takes the safe area into its content: "keep" leaves it as the page set it.
      Prop("insets") { (view: ScrollEdgeView, insets: String) in
        view.insets = insets
      }

      // The bottom edge effect's style: "soft" (the default), "hard" or "automatic".
      Prop("effect") { (view: ScrollEdgeView, effect: String) in
        view.effect = effect
      }

      // The page's scroll view is an inverted list: the screen's top is its UIKit bottom edge, and the screen's bottom its UIKit top.
      Prop("flipped") { (view: ScrollEdgeView, flipped: Bool) in
        view.flipped = flipped
      }

      OnViewDidUpdateProps { view in
        view.attachSoon()
      }
    }

    // The conversation's own soft edge under a bar (`BarBlurView`), for the list the system draws none for.
    View(BarBlurView.self) {
      // Which screen edge the blur belongs to: "top" (under the bar) or "bottom" (under the composer).
      Prop("from") { (view: BarBlurView, from: String) in
        view.fromBottom = from == "bottom"
        view.setNeedsLayout()
      }
      // How far from that edge the blur is near-opaque (the status bar's height, or the home indicator's).
      Prop("solid") { (view: BarBlurView, solid: Double) in
        view.solid = CGFloat(solid)
        view.setNeedsLayout()
      }
      // The length it fades to clear over, at the far end from that edge: before it the blur stays, dimmed (under the bar's controls, or the glass).
      Prop("ramp") { (view: BarBlurView, ramp: Double) in
        view.ramp = CGFloat(ramp)
        view.setNeedsLayout()
      }
      // The page's tone, which the dimming is made of.
      Prop("tone") { (view: BarBlurView, tone: UIColor) in
        view.tone = tone
        view.setNeedsLayout()
      }
    }
  }
}

final class ScrollEdgeView: ExpoView {
  /** "bottom": controls over the bottom of the page shape its edge effect; "top": the page's top edge effect is soft. */
  var edge = "bottom"
  var insets = "keep"
  var effect = "soft"
  var flipped = false
  private var interaction: UIScrollEdgeElementContainerInteraction?
  /**
   * The page's scroll view, held weakly: the page is React Native's own and is recycled and replaced under this
   * container, so nothing here keeps it alive or depends on it staying (UL-74). What watches it is `watch`, which
   * `letGo()` stops first, on every path that changes or drops the page (a switch, leaving the window, the view's own
   * deinit). An earlier version held the page strongly for a KVO observation of it that crashed in its removal
   * (SIGSEGV in `removeObserver:forKeyPath:`, UL-55) and later in its notification (UL-74): no KVO on a React Native
   * scroll view is left, see `ScrollWatch`.
   */
  private weak var page: UIScrollView?
  /**
   * What the page is watched through: for the bottom container its content size, so the bottom effect is asked for
   * again when rows arrive, and for the top container its offset, so the top edge effect is shown only while the page
   * is scrolled (AD5-1).
   */
  private var watch: ScrollWatch?
  /** How many times the page was searched without finding its scroll view: a page without one is not searched for ever. */
  private var misses = 0
  private var attachQueued = false
  private var insetCheckQueued = false
  /** The top edge's page: its adjusted top inset at the last look, so a growth of it is seen as one. */
  private var lastTop: CGFloat = 0

  deinit {
    watch?.stop()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // Out of the window the page is let go while it is surely alive: its own view may be destroyed any time after.
    guard window != nil else {
      letGo()
      return
    }
    misses = 0
    // UIKit calls this from inside the insertion that moved the view (`_addSubview:positioned:relativeTo:`), while the
    // views around it are half changed: reading them here crashed the app when the Forward screen opened (UL-53). The
    // page is looked for once the insertion is over, from the next main queue turn and from the first layout.
    setNeedsLayout()
    attachSoon()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if watch != nil, page?.window == nil {
      // The page's own view left the window under this container, or is gone (replaced): stop watching it now, and
      // look for the new one.
      letGo()
      misses = 0
    }
    // The page's scroll view may be mounted after this container: look again on the first layouts until it is found.
    if page == nil, misses < 8 {
      attach()
    } else {
      checkInsetSoon()
      // A page's rows arrive without a scroll: the bottom effect is asked for again on this container's layouts too.
      softenBottom()
    }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    checkInsetSoon()
  }

  /** Looks for the page after the current UIKit work is done, never from inside it. */
  func attachSoon() {
    guard !attachQueued else { return }
    attachQueued = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.attachQueued = false
      self.attach()
    }
  }

  /** Stops watching the page while it is alive, then lets the page and its interaction go. */
  private func letGo() {
    watch?.stop()
    watch = nil
    if let old = interaction {
      removeInteraction(old)
      interaction = nil
    }
    page = nil
  }

  private func attach() {
    guard window != nil else { return }
    guard let scroll = pageScrollView() else {
      misses += 1
      return
    }
    if edge == "top", flipped {
      attachBar(to: scroll)
      return
    }
    if edge == "top" {
      if page !== scroll {
        letGo()
        page = scroll
        lastTop = scroll.adjustedContentInset.top
        watch = ScrollWatch(scroll: scroll, kind: .offset) { [weak self] scroll in
          guard let self, self.page === scroll else { return }
          self.settleTopEffect(scroll)
        }
        settleAfterTransition()
      }
      let bar = barEffect(of: scroll)
      if bar.style != UIScrollEdgeEffect.Style.soft {
        bar.style = UIScrollEdgeEffect.Style.soft
      }
      settleTopEffect(scroll)
      return
    }
    if page === scroll, interaction != nil {
      softenBottom()
      return
    }
    letGo()
    let next = UIScrollEdgeElementContainerInteraction()
    next.scrollView = scroll
    next.edge = flipped ? .top : .bottom
    addInteraction(next)
    interaction = next
    page = scroll
    // The page's rows arrive after this container is mounted: the style is asked for again as its content changes size.
    watch = ScrollWatch(scroll: scroll, kind: .size) { [weak self] _ in self?.softenBottom() }
    softenBottom()
  }

  /**
   * An inverted list under the bar: the system draws the bar's edge effect on the scroll view's UIKit top edge, which is the
   * screen's bottom for a list turned upside down, and nothing at the screen's top, where crisp text ran under the clock and
   * the controls (C147). A container of floating views at the screen's top, here the bar's region, asks for the other edge:
   * with its interaction on the scroll view's bottom edge the system draws a soft effect under it, at the screen's top. The
   * effect is shown only while content has passed under the bar, as the top mark of a normal page (`settleTopEffect`). On the
   * Simulator the system drew nothing for this interaction on the app's own inverted list (the container sat on the scroll
   * view's bottom edge in its own coordinates, the effect soft and not hidden, and nothing was drawn), so the conversation
   * draws its top edge itself (`BarFade`); this asks for the system's too, which is what a build that draws it will show.
   */
  private func attachBar(to scroll: UIScrollView) {
    if page !== scroll || interaction == nil {
      letGo()
      let next = UIScrollEdgeElementContainerInteraction()
      next.scrollView = scroll
      next.edge = .bottom
      addInteraction(next)
      interaction = next
      page = scroll
      watch = ScrollWatch(scroll: scroll, kind: .offset) { [weak self] scroll in
        guard let self, self.page === scroll else { return }
        self.settleTopEffect(scroll)
      }
    }
    if scroll.bottomEdgeEffect.style != UIScrollEdgeEffect.Style.soft {
      scroll.bottomEdgeEffect.style = UIScrollEdgeEffect.Style.soft
    }
    settleTopEffect(scroll)
  }

  /**
   * The bottom edge effect is soft (UL-45, AD0-104, AD0-54). In a plain UIKit page the interaction alone, whose
   * style is `automatic`, draws nothing under controls over the page's bottom, at rest or scrolled; an explicit
   * style makes the system draw the fade under the controls and below them, at rest. In the app's own page the
   * system adds no edge effect view at all yet, with this style or with `hard` (see the card's report), so the
   * iOS action area stays an opaque band until that is solved; this style is the part that is known to work.
   */
  private func softenBottom() {
    guard edge != "top", let scroll = page else { return }
    let behavior: UIScrollView.ContentInsetAdjustmentBehavior? = switch insets {
    case "automatic": .automatic
    case "scrollableAxes": .scrollableAxes
    case "always": .always
    default: nil
    }
    if let behavior, scroll.contentInsetAdjustmentBehavior != behavior {
      scroll.contentInsetAdjustmentBehavior = behavior
    }
    let style: UIScrollEdgeEffect.Style = switch effect {
    case "hard": .hard
    case "automatic": .automatic
    default: .soft
    }
    let controls = controlsEffect(of: scroll)
    if controls.style != style {
      controls.style = style
    }
  }

  /** The edge effect the bar over the page's top shapes: the scroll view's top edge, or its bottom edge for an inverted list. */
  private func barEffect(of scroll: UIScrollView) -> UIScrollEdgeEffect {
    flipped ? scroll.bottomEdgeEffect : scroll.topEdgeEffect
  }

  /** The edge effect the controls over the page's bottom shape: the scroll view's bottom edge, or its top edge for an inverted list. */
  private func controlsEffect(of scroll: UIScrollView) -> UIScrollEdgeEffect {
    flipped ? scroll.topEdgeEffect : scroll.bottomEdgeEffect
  }

  /**
   * The top edge effect is shown while content has passed under the bar, and only then (AD5-1). At rest at its top
   * (the offset at or above the adjusted inset: a pull past the top too) nothing is under the bar to fade, whatever
   * the system thinks of a scroll view that starts under it, so the effect is hidden: the large title, the search
   * pills and the first block stay crisp. A page that does not scroll rests for good, so it never draws one. The
   * style stays soft, so the effect that shows once the page is scrolled is the soft one in the page tone (AD4-3).
   */
  private func settleTopEffect(_ scroll: UIScrollView) {
    let resting: Bool
    if flipped {
      // An inverted list rests under the bar at the end of its content, where its oldest message is (a list that does not
      // fill the page is at its end from the start): the offset from the end is nothing.
      let end = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
      resting = scroll.contentOffset.y >= end - 0.5
    } else {
      resting = scroll.contentOffset.y <= -scroll.adjustedContentInset.top + 0.5
    }
    let effect = barEffect(of: scroll)
    if effect.isHidden != resting {
      effect.isHidden = resting
    }
  }

  /** Reads the page's inset after the bar's change has reached it, never from inside the change. */
  private func checkInsetSoon() {
    guard edge == "top", !insetCheckQueued else { return }
    insetCheckQueued = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.insetCheckQueued = false
      self.checkInset()
    }
  }

  /**
   * The bar shows its large title whenever the page rests at its top (AD1-17). A page pushed over an inline bar
   * (Plans after Invite People, at the largest text) was left with the inline bar: the bar decides while the push
   * ends, from where the page's offset is then, and the page's list (a SwiftUI form) settles on its top inset only
   * after that, without telling the bar. The bar re-reads the page when the offset changes by a scroll: so once the
   * push is over, a page at rest at its top is moved one point and put back, which shows the large title, and a page
   * whose inset grew while its offset stayed on the old top follows the inset. A page the person has scrolled, or that
   * a finger or momentum moves, is never touched.
   */
  private func checkInset(settled: Bool = false) {
    guard edge == "top", let scroll = page else { return }
    settleTopEffect(scroll)
    // An inverted list has no large title to keep and no inset to follow at its top: the bar's region is all this does for it.
    guard !flipped else { return }
    let top = scroll.adjustedContentInset.top
    let before = lastTop
    lastTop = top
    guard !scroll.isTracking, !scroll.isDragging, !scroll.isDecelerating else { return }
    let x = scroll.contentOffset.x
    if top > before + 0.5, abs(scroll.contentOffset.y + before) < 1 {
      scroll.setContentOffset(CGPoint(x: x, y: -top), animated: false)
      return
    }
    guard settled, abs(scroll.contentOffset.y + top) < 1 else { return }
    scroll.setContentOffset(CGPoint(x: x, y: -top - 1), animated: false)
    DispatchQueue.main.async { [weak self, weak scroll] in
      guard let self, let scroll, self.page === scroll else { return }
      guard !scroll.isTracking, !scroll.isDragging, !scroll.isDecelerating else { return }
      let now = scroll.adjustedContentInset.top
      self.lastTop = now
      scroll.setContentOffset(CGPoint(x: x, y: -now), animated: false)
    }
  }

  /** Looks at the page's top again once the push or pop that brought the screen is over, which is when the bar decides. */
  private func settleAfterTransition() {
    guard !flipped else { return }
    guard let coordinator = screenController()?.transitionCoordinator else { return }
    coordinator.animate(alongsideTransition: nil) { [weak self] _ in
      DispatchQueue.main.async { self?.checkInset(settled: true) }
    }
  }

  /** The view controller of the screen this container is on: the nearest above it. */
  private func screenController() -> UIViewController? {
    var responder: UIResponder? = self
    while let next = responder?.next {
      if let controller = next as? UIViewController { return controller }
      responder = next
    }
    return nil
  }

  /**
   * The page's scroll view: from the nearest ancestor that holds one beside this container, the largest
   * whose frame this container overlaps, that is not a pager (a flow's pages hang from a paging scroll view
   * that fills the screen and never scrolls up or down; the page's list is inside it). Searching outward from
   * here keeps to this screen: a screen under a sheet is in another branch of the window's views.
   */
  private func pageScrollView() -> UIScrollView? {
    guard let window else { return nil }
    let mine = convert(bounds, to: window)
    var ancestor = superview
    while let root = ancestor {
      if let found = largestScrollView(in: root, overlapping: mine, in: window) { return found }
      ancestor = root.superview
    }
    return nil
  }

  private func largestScrollView(in root: UIView, overlapping mine: CGRect, in window: UIWindow) -> UIScrollView? {
    var best: UIScrollView?
    var bestArea: CGFloat = 0
    var pending: [UIView] = [root]
    while let view = pending.popLast() {
      if view === self { continue }
      if let scroll = view as? UIScrollView, !scroll.isPagingEnabled, scroll.bounds.height > mine.height * 2 {
        let frame = scroll.convert(scroll.bounds, to: window)
        let area = frame.width * frame.height
        if frame.intersection(mine).height > 0, area > bestArea {
          best = scroll
          bestArea = area
        }
      }
      pending.append(contentsOf: children(of: view))
    }
    return best
  }

  /**
   * The views directly inside `view`. `subviews` is read as its raw array: Swift's bridge of it traps on a null
   * entry (the crash was a null read inside `Array.append(contentsOf:)` of it), and a null is skipped here.
   */
  private func children(of view: UIView) -> [UIView] {
    let list = view.subviews as NSArray as CFArray
    var found: [UIView] = []
    for index in 0..<CFArrayGetCount(list) {
      guard let raw = CFArrayGetValueAtIndex(list, index) else { continue }
      found.append(Unmanaged<UIView>.fromOpaque(raw).takeUnretainedValue())
    }
    return found
  }
}
