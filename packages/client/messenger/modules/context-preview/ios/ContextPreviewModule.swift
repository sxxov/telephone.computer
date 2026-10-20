import ExpoModulesCore
import UIKit

/** One action of the menu: its key, its title, an SF Symbol and whether it is drawn destructive. */
struct ContextAction: Record {
  @Field var key: String = ""
  @Field var title: String = ""
  @Field var systemImage: String?
  @Field var destructive: Bool = false
}

/**
 * The long-press menu of a message (UL-07b): the system's context menu over the view's first child,
 * lifted without the system's shadow and without a background behind it. UIKit draws the lifted
 * preview's shadow from `UIPreviewParameters.shadowPath`; an empty path draws none, and a clear
 * background with a rounded `visiblePath` keeps the bubble's own shape.
 */
public final class ContextPreviewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ContextPreview")

    View(ContextPreviewView.self) {
      Events("onActionChosen")

      Prop("actions") { (view: ContextPreviewView, actions: [ContextAction]) in
        view.actions = actions
      }

      Prop("cornerRadius") { (view: ContextPreviewView, radius: Double) in
        view.cornerRadius = radius
      }
    }
  }
}

final class ContextPreviewView: ExpoView, UIContextMenuInteractionDelegate {
  let onActionChosen = EventDispatcher()
  var actions: [ContextAction] = []
  var cornerRadius: Double = 0

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addInteraction(UIContextMenuInteraction(delegate: self))
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    if actions.isEmpty { return nil }
    let chosen = onActionChosen
    let items = actions.map { action in
      UIAction(
        title: action.title,
        image: action.systemImage.flatMap { UIImage(systemName: $0) },
        attributes: action.destructive ? .destructive : []
      ) { _ in chosen(["key": action.key]) }
    }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { _ in
      UIMenu(children: items)
    }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    shadowlessPreview()
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    dismissalPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    shadowlessPreview()
  }

  /** The first child (the bubble), lifted with no shadow and no background, in its own rounded shape. */
  private func shadowlessPreview() -> UITargetedPreview? {
    guard window != nil else { return nil }
    let target = subviews.first ?? self
    let parameters = UIPreviewParameters()
    parameters.backgroundColor = .clear
    parameters.shadowPath = UIBezierPath()
    parameters.visiblePath = UIBezierPath(roundedRect: target.bounds, cornerRadius: CGFloat(cornerRadius))
    return UITargetedPreview(view: target, parameters: parameters)
  }
}
