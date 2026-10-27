import UIKit

/** One reaction of the palette: the key it reports, its emoji, what a screen reader says, and whether it is the person's own. */
struct PaletteReaction {
  var key = ""
  var emoji = ""
  var title = ""
  var picked = false
}

/** The four corner radii of the lifted content, in points: a bubble's own, its tail corner tighter than the rest. */
struct PreviewShape {
  var topLeft: CGFloat = 0
  var topRight: CGFloat = 0
  var bottomRight: CGFloat = 0
  var bottomLeft: CGFloat = 0
}

/**
 * The long-press menu of a message, as the best messengers draw it (AD2-12): the app's content is
 * dimmed as the system's own menu dims it (measured on the simulator, UL-52: a plain black dim, 20%
 * in light and 47% in dark, with no blur), the message is lifted from its place as a still copy in its
 * own corners with no shadow, as far as the system lifts it (about 9.5% larger, held inside the safe margin),
 * the reactions are their own glass capsule directly above it and the menu is a glass card directly
 * below it, all inside the safe area. The system can show a context menu only beside the preview it
 * lifts itself, with the reactions inside it, and cannot be asked to open one at a place (neither
 * `performPrimaryAction()` on a control nor on a button presents its menu, measured on iOS 27), so
 * the card is the app's own (`MenuCard`).
 */
final class MenuPresentation {
  private let source: UIView
  private let window: UIWindow
  private let shape: PreviewShape
  private let reactions: [PaletteReaction]
  private let onChosen: (String) -> Void
  private let onEnd: () -> Void

  private let overlay = UIView()
  private let dim = UIView()
  /** The system's own dim behind a menu: black at 20% in light and 47% in dark. */
  private let dimColor = UIColor { traits in
    UIColor.black.withAlphaComponent(traits.userInterfaceStyle == .dark ? 0.47 : 0.2)
  }
  /** How much larger the system lifts a message (a bubble 280 pt wide: 9.5%). */
  private let lift: CGFloat = 1.095
  private let lifted = UIView()
  private var palette: UIVisualEffectView?
  private var card: MenuCard?
  private var ended = false

  private let gap: CGFloat = 10
  private let edge: CGFloat = 12
  private let paletteHeight: CGFloat = 56

  init?(
    source: UIView, shape: PreviewShape, items: [MenuItemSpec], reactions: [PaletteReaction],
    onChosen: @escaping (String) -> Void, onEnd: @escaping () -> Void
  ) {
    guard let window = source.window, let snapshot = source.snapshotView(afterScreenUpdates: false) else { return nil }
    self.source = source
    self.window = window
    self.shape = shape
    self.reactions = reactions
    self.onChosen = onChosen
    self.onEnd = onEnd
    if !items.isEmpty {
      let card = MenuCard(items: items, width: min(MenuMetrics.width, window.bounds.width - 2 * edge))
      card.onChosen = { [weak self] key in
        self?.onChosen(key)
        self?.finish()
      }
      self.card = card
    }
    build(snapshot)
  }

  // MARK: Building

  private func build(_ snapshot: UIView) {
    let from = source.convert(source.bounds, to: window)
    overlay.frame = window.bounds
    overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    overlay.accessibilityViewIsModal = true
    dim.frame = overlay.bounds
    dim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    dim.backgroundColor = UIColor.black.withAlphaComponent(0)
    overlay.addSubview(dim)
    overlay.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tappedOutside)))

    lifted.frame = from
    snapshot.frame = lifted.bounds
    lifted.addSubview(snapshot)
    let mask = CAShapeLayer()
    mask.path = roundedPath(lifted.bounds, shape).cgPath
    lifted.layer.mask = mask
    overlay.addSubview(lifted)
  }

  /** The palette: a glass capsule of the reactions, the person's own marked, each as wide as a touch target. */
  private func makePalette() -> UIVisualEffectView {
    let capsule = UIVisualEffectView(effect: UIGlassEffect(style: .regular))
    capsule.cornerConfiguration = .capsule()
    let row = UIStackView(arrangedSubviews: reactions.map(makeButton))
    row.axis = .horizontal
    row.distribution = .fillEqually
    row.translatesAutoresizingMaskIntoConstraints = false
    capsule.contentView.addSubview(row)
    NSLayoutConstraint.activate([
      row.leadingAnchor.constraint(equalTo: capsule.contentView.leadingAnchor, constant: 6),
      row.trailingAnchor.constraint(equalTo: capsule.contentView.trailingAnchor, constant: -6),
      row.topAnchor.constraint(equalTo: capsule.contentView.topAnchor, constant: 6),
      row.bottomAnchor.constraint(equalTo: capsule.contentView.bottomAnchor, constant: -6),
    ])
    return capsule
  }

  private func makeButton(_ reaction: PaletteReaction) -> UIButton {
    var configuration = UIButton.Configuration.plain()
    configuration.attributedTitle = AttributedString(
      reaction.emoji, attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 28)]))
    configuration.contentInsets = .zero
    configuration.background.cornerRadius = 22
    configuration.background.backgroundColor = reaction.picked ? UIColor.label.withAlphaComponent(0.12) : .clear
    let button = UIButton(configuration: configuration)
    button.accessibilityLabel = reaction.title
    button.accessibilityTraits = reaction.picked ? [.button, .selected] : .button
    button.addAction(
      UIAction { [weak self] _ in
        UISelectionFeedbackGenerator().selectionChanged()
        self?.onChosen(reaction.key)
        self?.finish()
      }, for: .touchUpInside)
    button.widthAnchor.constraint(equalToConstant: 44).isActive = true
    button.heightAnchor.constraint(equalToConstant: 44).isActive = true
    return button
  }

  // MARK: Layout

  /** The top of what may be drawn: under the navigation bar the screen's view controller says. */
  private func topLimit() -> CGFloat {
    var responder: UIResponder? = source
    while let next = responder?.next {
      if let controller = next as? UIViewController {
        let inset = controller.view.safeAreaInsets.top
        return max(controller.view.convert(CGPoint(x: 0, y: inset), to: window).y, window.safeAreaInsets.top)
      }
      responder = next
    }
    return window.safeAreaInsets.top
  }

  /** Where the message stands, with the palette above it and the card below it: the message moves only as far as the safe area takes. */
  private func placed() -> (message: CGRect, palette: CGRect, card: CGRect) {
    let from = source.convert(source.bounds, to: window)
    let paletteSize = reactions.isEmpty
      ? CGSize.zero
      : CGSize(width: min(CGFloat(reactions.count) * 44 + 12, window.bounds.width - 2 * edge), height: paletteHeight)
    let above = reactions.isEmpty ? 0 : paletteSize.height + gap
    let cardSize = card?.fittedSize() ?? .zero
    let below = card == nil ? 0 : gap + cardSize.height
    let top = topLimit() + 8 + above
    let bottom = window.bounds.maxY - window.safeAreaInsets.bottom - 8
    var y = max(from.minY, top)
    let over = y + from.height + below - bottom
    if over > 0 { y = max(top, y - over) }
    let message = CGRect(x: from.minX, y: y, width: from.width, height: from.height)
    let trailing = from.midX > window.bounds.midX
    func across(_ width: CGFloat) -> CGFloat {
      let x = trailing ? message.maxX - width : message.minX
      return min(max(x, edge), window.bounds.maxX - edge - width)
    }
    return (
      message,
      CGRect(x: across(paletteSize.width), y: y - above, width: paletteSize.width, height: paletteSize.height),
      CGRect(x: across(cardSize.width), y: message.maxY + gap, width: cardSize.width, height: cardSize.height)
    )
  }

  // MARK: Showing and ending

  func show() {
    source.alpha = 0
    window.addSubview(overlay)
    let at = placed()
    var shown: [UIView] = []
    if !reactions.isEmpty {
      let capsule = makePalette()
      capsule.frame = at.palette
      overlay.addSubview(capsule)
      palette = capsule
      shown.append(capsule)
    }
    if let card {
      card.frame = at.card
      overlay.addSubview(card)
      shown.append(card)
    }
    for view in shown {
      view.alpha = 0
      view.transform = CGAffineTransform(scaleX: 0.7, y: 0.7)
    }
    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    // A screen reader moves to the menu's first piece: the reactions, or the card.
    UIAccessibility.post(notification: .screenChanged, argument: shown.first)
    UIView.animate(
      withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.82, initialSpringVelocity: 0,
      options: [.allowUserInteraction]
    ) {
      self.dim.backgroundColor = self.dimColor
      self.lifted.frame = at.message
      self.lifted.transform = CGAffineTransform(scaleX: self.lift, y: self.lift)
      self.lifted.center.x += self.keepInside(at.message)
      for view in shown {
        view.alpha = 1
        view.transform = .identity
      }
    }
  }

  /** How far the lifted message moves sideways so that, larger, it stays inside the safe margin as the system keeps it. */
  private func keepInside(_ message: CGRect) -> CGFloat {
    let half = message.width * lift / 2
    let low = message.midX - half
    let high = message.midX + half
    if low < edge { return edge - low }
    if high > window.bounds.maxX - edge { return window.bounds.maxX - edge - high }
    return 0
  }

  @objc private func tappedOutside() { finish() }

  /** The menu is done: the message goes back to its place and the content shows again. */
  func finish() {
    guard !ended else { return }
    ended = true
    let from = source.convert(source.bounds, to: window)
    UIView.animate(
      withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: []
    ) {
      self.dim.backgroundColor = UIColor.black.withAlphaComponent(0)
      self.lifted.transform = .identity
      self.lifted.frame = from
      for view in [self.palette, self.card] {
        view?.alpha = 0
        view?.transform = CGAffineTransform(scaleX: 0.7, y: 0.7)
      }
    } completion: { _ in
      self.teardown()
      self.onEnd()
    }
  }

  /** At once, with no motion: the view left the screen. */
  func cancel() {
    guard !ended else { return }
    ended = true
    teardown()
    onEnd()
  }

  private func teardown() {
    source.alpha = 1
    overlay.removeFromSuperview()
  }
}

/** A rectangle with a radius of its own at each corner, each held to what the rectangle can take. */
func roundedPath(_ rect: CGRect, _ radii: PreviewShape) -> UIBezierPath {
  let room = min(rect.width, rect.height) / 2
  let topLeft = min(radii.topLeft, room)
  let topRight = min(radii.topRight, room)
  let bottomRight = min(radii.bottomRight, room)
  let bottomLeft = min(radii.bottomLeft, room)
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
