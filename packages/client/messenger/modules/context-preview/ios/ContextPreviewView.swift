import ExpoModulesCore
import UIKit

/**
 * The view that wraps the content a long press lifts. UIKit shows a targeted preview's view live and
 * never hides or moves it, so a preview of the content itself leaves the content drawn in its place
 * under the menu (AD0-20, drawn twice). The lifted preview is therefore a still copy of the content,
 * clipped to its own four corner radii, and the content is hidden from the moment the menu is up
 * until it is gone.
 */
final class ContextPreviewView: ExpoView, UIContextMenuInteractionDelegate {
  let onActionChosen = EventDispatcher()
  var actions: [ContextAction] = []
  var corners = PreviewCorners()

  /** The copies of the content for one menu: the one it is lifted as, and the one it lands as. */
  private var liftCopy: UIView?
  private var landCopy: UIView?
  /** The content, while it is hidden under an open menu. */
  private weak var hiddenContent: UIView?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addInteraction(UIContextMenuInteraction(delegate: self))
  }

  /** The view that is lifted: the first child, the one view around the content (the view itself when it has none). */
  private var content: UIView { subviews.first ?? self }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    // A menu that was up when the view left the screen never reports its end: the content must not stay hidden.
    if newWindow == nil { showContent() }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    if actions.isEmpty { return nil }
    liftCopy = content.snapshotView(afterScreenUpdates: false)
    landCopy = content.snapshotView(afterScreenUpdates: false)
    let items = menuElements(for: actions) { [weak self] key in self?.onActionChosen(["key": key]) }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { _ in
      UIMenu(children: items)
    }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    // Only where a copy stands in for the content: without one the system lifts the content itself, which must stay.
    guard liftCopy != nil, landCopy != nil else { return }
    hiddenContent = content
    content.alpha = 0
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    // The content comes back as the copy lands on it, so there is never a moment with neither.
    guard let animator else {
      showContent()
      return
    }
    animator.addCompletion { [weak self] in
      self?.showContent()
      self?.liftCopy = nil
      self?.landCopy = nil
    }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    preview(of: liftCopy)
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    dismissalPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    preview(of: landCopy)
  }

  private func showContent() {
    hiddenContent?.alpha = 1
    hiddenContent = nil
  }

  /** The copy, lifted from and landing on the content's place, with no shadow and no background, in the content's own four corners. */
  private func preview(of copy: UIView?) -> UITargetedPreview? {
    guard window != nil else { return nil }
    guard let copy else {
      // No copy could be made: the content itself is lifted, as it was before, and stays where it is.
      return UITargetedPreview(view: content, parameters: parameters(for: content.bounds))
    }
    copy.frame = CGRect(origin: .zero, size: content.bounds.size)
    let place = UIPreviewTarget(container: self, center: convert(content.center, from: content.superview))
    return UITargetedPreview(view: copy, parameters: parameters(for: copy.bounds), target: place)
  }

  /** No shadow and no background, clipped to the four corners. */
  private func parameters(for bounds: CGRect) -> UIPreviewParameters {
    let parameters = UIPreviewParameters()
    parameters.backgroundColor = .clear
    parameters.shadowPath = UIBezierPath()
    parameters.visiblePath = roundedPath(bounds, corners)
    return parameters
  }
}

/** A rectangle with a radius of its own at each corner, each held to what the rectangle can take. */
func roundedPath(_ rect: CGRect, _ radii: PreviewCorners) -> UIBezierPath {
  let room = min(rect.width, rect.height) / 2
  let topLeft = min(CGFloat(radii.topLeft), room)
  let topRight = min(CGFloat(radii.topRight), room)
  let bottomRight = min(CGFloat(radii.bottomRight), room)
  let bottomLeft = min(CGFloat(radii.bottomLeft), room)
  let path = UIBezierPath()
  path.move(to: CGPoint(x: rect.minX + topLeft, y: rect.minY))
  path.addLine(to: CGPoint(x: rect.maxX - topRight, y: rect.minY))
  path.addArc(
    withCenter: CGPoint(x: rect.maxX - topRight, y: rect.minY + topRight), radius: topRight,
    startAngle: -.pi / 2, endAngle: 0, clockwise: true)
  path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - bottomRight))
  path.addArc(
    withCenter: CGPoint(x: rect.maxX - bottomRight, y: rect.maxY - bottomRight), radius: bottomRight,
    startAngle: 0, endAngle: .pi / 2, clockwise: true)
  path.addLine(to: CGPoint(x: rect.minX + bottomLeft, y: rect.maxY))
  path.addArc(
    withCenter: CGPoint(x: rect.minX + bottomLeft, y: rect.maxY - bottomLeft), radius: bottomLeft,
    startAngle: .pi / 2, endAngle: .pi, clockwise: true)
  path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + topLeft))
  path.addArc(
    withCenter: CGPoint(x: rect.minX + topLeft, y: rect.minY + topLeft), radius: topLeft,
    startAngle: .pi, endAngle: .pi * 3 / 2, clockwise: true)
  path.close()
  return path
}
