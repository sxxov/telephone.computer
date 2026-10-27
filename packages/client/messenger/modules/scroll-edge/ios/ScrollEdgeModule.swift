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

      OnViewDidUpdateProps { view in
        view.attachSoon()
      }
    }
  }
}

final class ScrollEdgeView: ExpoView {
  /** "bottom": controls over the bottom of the page shape its edge effect; "top": the page's top edge effect is soft. */
  var edge = "bottom"
  var insets = "keep"
  var effect = "soft"
  private var interaction: UIScrollEdgeElementContainerInteraction?
  /**
   * The page's scroll view, held strongly for as long as this container watches it. The bottom container watches its
   * content size through KVO, and the app crashed in the removal of such an observation when the page it watched had
   * been replaced (SIGSEGV in `removeObserver:forKeyPath:`, from this view's `attach()`, UL-55; the cause was not
   * reproduced outside the app). A KVO observation is ended while the observed object is alive and known: `letGo()`
   * ends it first and only then lets the page go, on every path that changes or drops the page (a switch, leaving the
   * window, the view's own deinit), so no observation outlives a controlled removal.
   */
  private var page: UIScrollView?
  /** What the bottom container's page is watched through, so the bottom effect is asked for again when its content changes size. */
  private var observation: NSKeyValueObservation?
  /** How many times the page was searched without finding its scroll view: a page without one is not searched for ever. */
  private var misses = 0
  private var attachQueued = false
  private var insetCheckQueued = false
  /** The top edge's page: its adjusted top inset at the last look, so a growth of it is seen as one. */
  private var lastTop: CGFloat = 0
  /**
   * What the top edge's page is watched through, so its top edge effect is shown only while the page is scrolled
   * (AD5-1). Ended with `letGo()` before the page is let go, as the bottom container's observation is.
   */
  private var offsetObservation: NSKeyValueObservation?

  deinit {
    observation?.invalidate()
    offsetObservation?.invalidate()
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
    if let held = page, held.window == nil {
      // The page's own view left the window under this container (replaced): let it go now, and look for the new one.
      letGo()
      misses = 0
    }
    // The page's scroll view may be mounted after this container: look again on the first layouts until it is found.
    if page == nil, misses < 8 { attach() } else { checkInsetSoon() }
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

  /** Ends the observation of the page while it is alive, then lets the page and its interaction go. */
  private func letGo() {
    observation?.invalidate()
    observation = nil
    offsetObservation?.invalidate()
    offsetObservation = nil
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
    if edge == "top" {
      if page !== scroll {
        letGo()
        page = scroll
        lastTop = scroll.adjustedContentInset.top
        offsetObservation = scroll.observe(\.contentOffset, options: [.new]) { [weak self, weak scroll] _, _ in
          guard let self, let scroll, self.page === scroll else { return }
          self.settleTopEffect(scroll)
        }
        settleAfterTransition()
      }
      if scroll.topEdgeEffect.style != UIScrollEdgeEffect.Style.soft {
        scroll.topEdgeEffect.style = UIScrollEdgeEffect.Style.soft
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
    next.edge = .bottom
    addInteraction(next)
    interaction = next
    page = scroll
    // The page's rows arrive after this container is mounted: the style is asked for again as its content changes size.
    observation = scroll.observe(\.contentSize, options: [.new]) { [weak self] _, _ in self?.softenBottom() }
    softenBottom()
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
    switch insets {
    case "automatic": scroll.contentInsetAdjustmentBehavior = .automatic
    case "scrollableAxes": scroll.contentInsetAdjustmentBehavior = .scrollableAxes
    case "always": scroll.contentInsetAdjustmentBehavior = .always
    default: break
    }
    switch effect {
    case "hard": scroll.bottomEdgeEffect.style = UIScrollEdgeEffect.Style.hard
    case "automatic": scroll.bottomEdgeEffect.style = UIScrollEdgeEffect.Style.automatic
    default: scroll.bottomEdgeEffect.style = UIScrollEdgeEffect.Style.soft
    }
  }

  /**
   * The top edge effect is shown while content has passed under the bar, and only then (AD5-1). At rest at its top
   * (the offset at or above the adjusted inset: a pull past the top too) nothing is under the bar to fade, whatever
   * the system thinks of a scroll view that starts under it, so the effect is hidden: the large title, the search
   * pills and the first block stay crisp. A page that does not scroll rests for good, so it never draws one. The
   * style stays soft, so the effect that shows once the page is scrolled is the soft one in the page tone (AD4-3).
   */
  private func settleTopEffect(_ scroll: UIScrollView) {
    let resting = scroll.contentOffset.y <= -scroll.adjustedContentInset.top + 0.5
    if scroll.topEdgeEffect.isHidden != resting {
      scroll.topEdgeEffect.isHidden = resting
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
