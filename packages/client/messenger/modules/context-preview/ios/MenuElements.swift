import UIKit

/**
 * One item of the menu below the lifted message: its key, its title, an SF Symbol, whether it is
 * drawn destructive, dimmed (disabled) or checked, its second line, and the group it belongs to.
 * Neighbouring items with one group are one inline section of the menu, under the group's title
 * when it has one.
 */
struct MenuItemSpec {
  var key = ""
  var title = ""
  var systemImage: String?
  var destructive = false
  var disabled = false
  var picked = false
  var detail: String?
  var group: String?
  var groupTitle: String?
}

/**
 * The menu's items in order. Neighbours of one group are an inline section, which the system sets
 * apart with a divider; an item with no group stands alone.
 */
func menuElements(for items: [MenuItemSpec], onChosen: @escaping (String) -> Void) -> [UIMenuElement] {
  // A menu that draws symbols has a leading column for them, and an item without one starts its words a column
  // further left: two leading edges (AD0-21). Such an item keeps the column with an empty image.
  let reservesImage = items.contains { $0.systemImage != nil }
  var elements: [UIMenuElement] = []
  var index = 0
  while index < items.count {
    let first = items[index]
    guard let group = first.group else {
      elements.append(menuAction(first, reservesImage, onChosen))
      index += 1
      continue
    }
    var section: [MenuItemSpec] = []
    while index < items.count, items[index].group == group {
      section.append(items[index])
      index += 1
    }
    elements.append(
      UIMenu(
        title: first.groupTitle ?? "",
        options: .displayInline,
        children: section.map { menuAction($0, reservesImage, onChosen) }))
  }
  return elements
}

/** One item: its symbol and second line, red when it loses something, dimmed when disabled, checked when picked. */
private func menuAction(_ item: MenuItemSpec, _ reservesImage: Bool, _ onChosen: @escaping (String) -> Void) -> UIAction {
  var attributes: UIMenuElement.Attributes = []
  if item.destructive { attributes.insert(.destructive) }
  if item.disabled { attributes.insert(.disabled) }
  let image = item.systemImage.flatMap { UIImage(systemName: $0) } ?? (reservesImage ? emptyImage : nil)
  return UIAction(
    title: item.title,
    subtitle: item.detail,
    image: image,
    attributes: attributes,
    state: item.picked ? .on : .off
  ) { _ in onChosen(item.key) }
}

/** An image with nothing in it, as wide as a symbol: it keeps an item's place in the leading column of images. */
private let emptyImage: UIImage = {
  let size = CGSize(width: 22, height: 22)
  return UIGraphicsImageRenderer(size: size).image { _ in }.withRenderingMode(.alwaysOriginal)
}()
