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
 * a lighter band with a hard edge and a divider where the page runs under it.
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
  private weak var softened: UIScrollView?
  /** What the page's scroll view is watched through, so the bottom effect is asked for again when its content changes size. */
  private var observations: [NSKeyValueObservation] = []
  /** How many times the page was searched without finding its scroll view: a page without one is not searched for ever. */
  private var misses = 0
  private var attachQueued = false

  override func didMoveToWindow() {
    super.didMoveToWindow()
    misses = 0
    // UIKit calls this from inside the insertion that moved the view (`_addSubview:positioned:relativeTo:`), while the
    // views around it are half changed: reading them here crashed the app when the Forward screen opened (UL-53). The
    // page is looked for once the insertion is over, from the next main queue turn and from the first layout.
    setNeedsLayout()
    attachSoon()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    // The page's scroll view may be mounted after this container: look again on the first layouts until it is found.
    if interaction == nil, softened == nil, misses < 8 { attach() }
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

  private func attach() {
    guard window != nil else { return }
    guard let scroll = pageScrollView() else {
      misses += 1
      return
    }
    if edge == "top" {
      if softened !== scroll {
        scroll.topEdgeEffect.style = UIScrollEdgeEffect.Style.soft
        softened = scroll
      }
      return
    }
    if interaction?.scrollView === scroll {
      softenBottom()
      return
    }
    if let old = interaction { removeInteraction(old) }
    let next = UIScrollEdgeElementContainerInteraction()
    next.scrollView = scroll
    next.edge = .bottom
    addInteraction(next)
    interaction = next
    // The page's rows arrive after this container is mounted: the style is asked for again as its content changes size.
    observations = [
      scroll.observe(\.contentSize, options: [.new]) { [weak self] _, _ in self?.softenBottom() },
    ]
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
    guard let scroll = interaction?.scrollView else { return }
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
