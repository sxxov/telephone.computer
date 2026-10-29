import UIKit

/**
 * The stacked search field under a large title as the system's Liquid Glass capsule (C147, UL-72). UIKit draws that field
 * with its default fill (the tertiary system fill) and the glass only while search is active or the bar pins it, and the
 * navigation bar has no property for another material, so the field that the system lays out, collapses with the title and
 * cancels is kept and only its backing changes: the system's own fill views are hidden and a glass effect view in the
 * field's capsule goes under its content. Nothing is drawn by the app, so the bar's behaviour, its first paint and its
 * Cancel are the system's.
 *
 * UIKit puts its fill back whenever it rebuilds the field's backing: when search starts and ends, and while the bar moves
 * between pages (a push into a chat, the swipe back to the chats; W5-home, the owner's walkthrough of 2026-10-29: the field
 * dropped to the flat fill and came back to glass). So the glass is kept, not applied once: `GlassBacking` hides the fill
 * again each time it is laid out or moved, and `apply()` hides it again on a field that already has the glass (it used to
 * stop there, so a fill that came back stayed, painting over the glass).
 */
enum SearchGlass {
  /** Marks the glass view this file adds, so a field is never given a second one. */
  static let tag = 0x5EA2C4

  /** Gives every visible search field of the key window the glass; returns how many have it. */
  static func apply() -> Int {
    var count = 0
    for scene in UIApplication.shared.connectedScenes {
      guard let windowScene = scene as? UIWindowScene else { continue }
      for window in windowScene.windows where window.isKeyWindow {
        for field in fields(in: window) where restyle(field) { count += 1 }
      }
    }
    return count
  }

  private static func fields(in view: UIView) -> [UISearchTextField] {
    var found: [UISearchTextField] = []
    if let field = view as? UISearchTextField { found.append(field) }
    for sub in view.subviews { found += fields(in: sub) }
    return found
  }

  /** The views that back the field, named for what they are (matched by name, never by type: they are not public). */
  private static func isSystemFill(_ view: UIView) -> Bool {
    view.tag != tag && String(describing: type(of: view)).contains("Background")
  }

  /** Hides what UIKit draws as the field's fill: the views that back it, and the field's own colour. Cheap when nothing came back. */
  static func hideSystemFill(in field: UIView) {
    for sub in field.subviews where isSystemFill(sub) {
      if sub.alpha != 0 { sub.alpha = 0 }
      if !sub.isHidden { sub.isHidden = true }
    }
    if field.backgroundColor != .clear { field.backgroundColor = .clear }
  }

  private static func restyle(_ field: UISearchTextField) -> Bool {
    guard field.window != nil, !field.isHidden else { return false }
    hideSystemFill(in: field)
    if field.viewWithTag(tag) != nil { return true }
    let glass = GlassBacking(effect: UIGlassEffect())
    glass.tag = tag
    glass.isUserInteractionEnabled = false
    glass.cornerConfiguration = .capsule()
    glass.frame = field.bounds
    glass.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    field.insertSubview(glass, at: 0)
    return true
  }
}

/**
 * The glass behind the field's content, which also keeps the field's system fill hidden: it is laid out with the field
 * whenever the bar moves the field (every frame of a push or an interactive pop) and told when it joins a window, and each
 * time it hides the fill UIKit has put back, in the same pass, before the frame is drawn.
 */
final class GlassBacking: UIVisualEffectView {
  override func layoutSubviews() {
    super.layoutSubviews()
    keep()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    keep()
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    keep()
  }

  private func keep() {
    guard let field = superview else { return }
    SearchGlass.hideSystemFill(in: field)
  }
}
