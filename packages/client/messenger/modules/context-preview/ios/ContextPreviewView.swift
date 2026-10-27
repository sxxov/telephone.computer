import ExpoModulesCore
import UIKit

/**
 * The view that wraps the content a long press lifts. A long press opens the message's menu
 * (`MenuPresentation`): the content is hidden from the moment the menu is up until it is gone, and
 * a still copy of it is what is lifted, so it is never drawn twice (AD0-20).
 */
final class ContextPreviewView: ExpoView {
  let onActionChosen = EventDispatcher()
  var actions: [ContextAction] = []
  var corners = PreviewCorners()

  private var presentation: MenuPresentation?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    let press = UILongPressGestureRecognizer(target: self, action: #selector(pressed(_:)))
    // A little sooner than React Native's own long press, which the recognizer then cancels.
    press.minimumPressDuration = 0.35
    addGestureRecognizer(press)
  }

  /** The view that is lifted: the first child, the one view around the content (the view itself when it has none). */
  private var content: UIView { subviews.first ?? self }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    // A menu that was up when the view left the screen never reports its end: the content must not stay hidden.
    if newWindow == nil { presentation?.cancel() }
  }

  @objc private func pressed(_ press: UILongPressGestureRecognizer) {
    guard press.state == .began, presentation == nil, !actions.isEmpty else { return }
    presentation = MenuPresentation(
      source: content,
      shape: corners.shape,
      items: actions.filter { !$0.isReaction }.map(\.item),
      reactions: actions.filter(\.isReaction).map(\.reaction),
      onChosen: { [weak self] key in self?.onActionChosen(["key": key]) },
      onEnd: { [weak self] in self?.presentation = nil })
    presentation?.show()
  }
}
