import UIKit

/**
 * The stacked search field under a large title as the system's Liquid Glass capsule (C147, UL-72). UIKit draws that field
 * with its default fill (the tertiary system fill) and the glass only while search is active or the bar pins it, and the
 * navigation bar has no property for another material, so the field that the system lays out, collapses with the title and
 * cancels is kept and only its backing changes: the system's own fill views are hidden and a glass effect view in the
 * field's capsule goes under its content. Nothing is drawn by the app, so the bar's behaviour, its first paint and its
 * Cancel are the system's.
 *
 * Applying it again is harmless: a field that already has the glass is left as it is.
 */
enum SearchGlass {
  /** Marks the glass view this file adds, so a field is never given a second one. */
  private static let tag = 0x5EA2C4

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

  private static func restyle(_ field: UISearchTextField) -> Bool {
    guard field.window != nil, !field.isHidden else { return false }
    if field.viewWithTag(tag) != nil { return true }
    // The system's fill: the views that back the field, named for what they are (matched by name, never by type: they are not public).
    for sub in field.subviews where String(describing: type(of: sub)).contains("Background") {
      sub.alpha = 0
    }
    field.backgroundColor = .clear
    let glass = UIVisualEffectView(effect: UIGlassEffect())
    glass.tag = tag
    glass.isUserInteractionEnabled = false
    glass.cornerConfiguration = .capsule()
    glass.frame = field.bounds
    glass.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    field.insertSubview(glass, at: 0)
    return true
  }
}
