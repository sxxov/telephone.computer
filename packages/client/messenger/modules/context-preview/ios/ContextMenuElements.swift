import UIKit

/**
 * The menu's actions in order. Neighbours of one group are an inline section, which the system sets
 * apart with a divider; a section whose actions all carry an emoji is a palette, one row of emoji
 * (AD0-21). An action with no group stands alone.
 */
func menuElements(for actions: [ContextAction], onChosen: @escaping (String) -> Void) -> [UIMenuElement] {
  // A menu that draws symbols has a leading column for them, and an item without one starts its words a column
  // further left: two leading edges (AD0-21). Such an item keeps the column with an empty image.
  let reservesImage = actions.contains { $0.systemImage != nil }
  var elements: [UIMenuElement] = []
  var index = 0
  while index < actions.count {
    let first = actions[index]
    guard let group = first.group else {
      elements.append(menuAction(first, reservesImage, onChosen))
      index += 1
      continue
    }
    var section: [ContextAction] = []
    while index < actions.count, actions[index].group == group {
      section.append(actions[index])
      index += 1
    }
    let palette = section.allSatisfy { ($0.emoji ?? "").isEmpty == false }
    elements.append(
      UIMenu(
        title: first.groupTitle ?? "",
        options: palette ? [.displayInline, .displayAsPalette] : .displayInline,
        children: section.map { menuAction($0, reservesImage, onChosen) }))
  }
  return elements
}

/** One action: its symbol or emoji and second line, red when it loses something, dimmed when disabled, checked when picked. */
private func menuAction(_ action: ContextAction, _ reservesImage: Bool, _ onChosen: @escaping (String) -> Void) -> UIAction {
  var attributes: UIMenuElement.Attributes = []
  if action.destructive { attributes.insert(.destructive) }
  if action.disabled { attributes.insert(.disabled) }
  return UIAction(
    title: action.title,
    subtitle: action.detail,
    image: imageOf(action) ?? (reservesImage ? emptyImage : nil),
    attributes: attributes,
    state: action.picked ? .on : .off
  ) { _ in onChosen(action.key) }
}

/** An action's image: its emoji where it is in a palette, else its SF Symbol. */
private func imageOf(_ action: ContextAction) -> UIImage? {
  if let emoji = action.emoji, !emoji.isEmpty { return emojiImage(emoji) }
  if let name = action.systemImage { return UIImage(systemName: name) }
  return nil
}

/** An image with nothing in it, as wide as a symbol: it keeps an item's place in the leading column of images. */
private let emptyImage: UIImage = {
  let size = CGSize(width: 22, height: 22)
  return UIGraphicsImageRenderer(size: size).image { _ in }.withRenderingMode(.alwaysOriginal)
}()

/** The side of an emoji's image: the size of a palette's glyph, so the row sits as the system's own palettes do. */
private let emojiSide: CGFloat = 28

/** An emoji drawn to an image that keeps its colours (a template image would be tinted flat). */
private func emojiImage(_ emoji: String) -> UIImage {
  let size = CGSize(width: emojiSide, height: emojiSide)
  let font = UIFont.systemFont(ofSize: emojiSide * 0.8)
  let image = UIGraphicsImageRenderer(size: size).image { _ in
    let text = emoji as NSString
    let drawn = text.size(withAttributes: [.font: font])
    text.draw(
      at: CGPoint(x: (size.width - drawn.width) / 2, y: (size.height - drawn.height) / 2),
      withAttributes: [.font: font])
  }
  return image.withRenderingMode(.alwaysOriginal)
}
