import ExpoModulesCore
import UIKit

/**
 * One action of the menu: its key, its title, an SF Symbol, whether it is drawn destructive, dimmed
 * (disabled) or marked as picked, its second line, and the group it belongs to. Neighbouring actions
 * with one group are one inline section of the menu, under the group's title when it has one.
 */
struct ContextAction: Record {
  @Field var key: String = ""
  @Field var title: String = ""
  @Field var systemImage: String?
  @Field var destructive: Bool = false
  @Field var disabled: Bool = false
  @Field var picked: Bool = false
  @Field var detail: String?
  @Field var group: String?
  @Field var groupTitle: String?
}

/**
 * The long-press menu of a message (UL-07b): the system's context menu over the view's first child,
 * lifted without the system's shadow and without a background behind it, with its actions in inline
 * sections (a group, under its title), a picked mark, disabled items and a second line per item. UIKit draws the lifted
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
    let items = menuElements()
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { _ in
      UIMenu(children: items)
    }
  }

  /** The actions in order; neighbours of one group are an inline section, which the system sets apart with a divider. */
  private func menuElements() -> [UIMenuElement] {
    var elements: [UIMenuElement] = []
    var index = 0
    while index < actions.count {
      let first = actions[index]
      guard let group = first.group else {
        elements.append(menuAction(first))
        index += 1
        continue
      }
      var section: [UIMenuElement] = []
      while index < actions.count, actions[index].group == group {
        section.append(menuAction(actions[index]))
        index += 1
      }
      elements.append(UIMenu(title: first.groupTitle ?? "", options: .displayInline, children: section))
    }
    return elements
  }

  /** One action: its symbol and second line, red when it loses something, dimmed when disabled, checked when picked. */
  private func menuAction(_ action: ContextAction) -> UIAction {
    let chosen = onActionChosen
    var attributes: UIMenuElement.Attributes = []
    if action.destructive { attributes.insert(.destructive) }
    if action.disabled { attributes.insert(.disabled) }
    return UIAction(
      title: action.title,
      subtitle: action.detail,
      image: action.systemImage.flatMap { UIImage(systemName: $0) },
      attributes: attributes,
      state: action.picked ? .on : .off
    ) { _ in chosen(["key": action.key]) }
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
