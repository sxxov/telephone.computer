import UIKit

/**
 * What a page's scroll view is watched through (UL-74). The page's scroll view is almost always React Native's own
 * (Fabric's `RCTScrollViewComponentView` holds an `RCTEnhancedScrollView`), and that view is recycled between screens
 * and written to from outside UIKit (`scrollTo` from JS and from Reanimated, `prepareForRecycle`). KVO on its
 * `contentOffset` swizzles the instance's class and routes every one of those writes through Foundation's notifying
 * setter; three main-thread crashes on 2026-10-29 (00:56, 04:09, 04:32) were that setter, `_NSSetPointValueAndNotify`,
 * reading a corrupt record inside `CFDictionaryGetValue`, from `-[RCTScrollViewComponentView scrollToOffset:animated:]`.
 * So a React Native scroll view is never observed through KVO here: the watch registers as one of its scroll
 * listeners (`addScrollListener:`, the component view's own multicast of `UIScrollViewDelegate`, which holds its
 * listeners weakly) and is told in `scrollViewDidScroll`, which UIKit calls on every offset change, programmatic or not.
 *
 * Only a scroll view that is not React Native's (a SwiftUI list or a UIKit page, whose delegate belongs to its host and
 * is never replaced from here) is watched through KVO, and that scroll view is then held strongly until `stop()`,
 * which ends the observation while the observed view is certainly alive.
 *
 * `stop()` is called by the owner on every path that drops the page; the watch never calls it from its own `deinit`,
 * because passing a deinitializing object to Objective-C is not allowed to retain it.
 */
final class ScrollWatch: NSObject, UIScrollViewDelegate {
  /** What changes the owner wants to hear of: the page's offset or the size of its content. */
  enum Kind { case offset, size }

  private static let addListener = NSSelectorFromString("addScrollListener:")
  private static let removeListener = NSSelectorFromString("removeScrollListener:")

  private let kind: Kind
  private let changed: (UIScrollView) -> Void
  /** The page, weakly: the watch never keeps a React Native scroll view alive. */
  private weak var scroll: UIScrollView?
  /** The React Native component view the watch is a listener of, while there is one. */
  private weak var host: UIView?
  /** The KVO fallback's page and observation, for a scroll view that is not React Native's. */
  private var pinned: UIScrollView?
  private var observation: NSKeyValueObservation?
  private var lastSize = CGSize.zero

  init(scroll: UIScrollView, kind: Kind, changed: @escaping (UIScrollView) -> Void) {
    self.kind = kind
    self.changed = changed
    self.scroll = scroll
    super.init()
    lastSize = scroll.contentSize
    if let owner = scroll.superview, owner.responds(to: Self.addListener) {
      host = owner
      _ = owner.perform(Self.addListener, with: self)
      return
    }
    pinned = scroll
    switch kind {
    case .offset:
      observation = scroll.observe(\.contentOffset, options: []) { [weak self] view, _ in self?.fire(view) }
    case .size:
      observation = scroll.observe(\.contentSize, options: []) { [weak self] view, _ in self?.fire(view) }
    }
  }

  /** Ends the registration or the observation while the page and its host are alive, and lets the page go. */
  func stop() {
    observation?.invalidate()
    observation = nil
    pinned = nil
    if let owner = host { _ = owner.perform(Self.removeListener, with: self) }
    host = nil
    scroll = nil
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    guard kind == .offset || scrollView.contentSize != lastSize else { return }
    fire(scrollView)
  }

  private func fire(_ view: UIScrollView) {
    guard view === scroll else { return }
    lastSize = view.contentSize
    changed(view)
  }
}
