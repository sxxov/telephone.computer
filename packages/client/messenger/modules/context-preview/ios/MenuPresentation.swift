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
/**
 * Keeps the overlay's tap for what lies outside the menu: a touch that begins on the capsule or the card is theirs
 * (a row of the card, a reaction), and must not also be the tap that ends the menu, which took the touch from them:
 * Forward, Select text and the card's other rows did nothing but close the menu (UL-56).
 */
private final class OutsideTap: NSObject, UIGestureRecognizerDelegate {
  weak var palette: UIView?
  weak var card: UIView?

  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    for piece in [palette, card] {
      if let piece, touch.view?.isDescendant(of: piece) == true { return false }
    }
    return true
  }
}

final class MenuPresentation {
  private let source: UIView
  /** What lies with the message and is lifted with it: its reactions' capsule, which is part of the message (AD5-9). */
  private let attachment: UIView?
  /** The view the menu stays clear of at the bottom of the screen: the composer's dock (AD5-11). */
  private let floor: UIView?
  private let window: UIWindow
  private let shape: PreviewShape
  private let reactions: [PaletteReaction]
  private let onChosen: (String) -> Void
  private let onEnd: () -> Void

  private let overlay = UIView()
  private let outside = OutsideTap()
  private let dim = UIView()
  /** The system's own dim behind a menu: black at 20% in light and 47% in dark. */
  private let dimColor = UIColor { traits in
    UIColor.black.withAlphaComponent(traits.userInterfaceStyle == .dark ? 0.47 : 0.2)
  }
  /** How much larger the system lifts a message (a bubble 280 pt wide: 9.5%). */
  private let lift: CGFloat = 1.095
  private let lifted = UIView()
  /** The still copy of the attachment, lifted with the message as one piece. */
  private var liftedAttachment: UIView?
  private var palette: UIView?
  private var card: MenuCard?
  private var ended = false
  /** The menu that is keeping its message lifted above the reply sheet: the one `hold` gives a place to and `release` lets go of (W4-SHEET-3). */
  /** Held strongly: the view that opened the menu is replaced as the sheet opens and goes, and the menu would go with it (measured: a screen left soon after Reply left the copy over the chat list for good). */
  static var holding: MenuPresentation?
  private var keeping = false
  /** The sheet has given the message its place: a reply that never gets one lets it go home (the sheet did not open). */
  private var given = false
  /** Where the message and its attachment stood in the window when the menu opened. */
  private var home = CGRect.zero
  private var attachmentHome: CGRect?

  private let gap: CGFloat = 10
  /**
   * The system's card starts 16.8 pt under the preview it belongs to, 6 pt further than the palette's gap above
   * it (measured on the system's own menu, UL-56 harness, AD4-14).
   */
  private let cardGap: CGFloat = 16.8
  private let edge: CGFloat = 12
  private let paletteHeight: CGFloat = 56

  init?(
    source: UIView, attachment: UIView?, floor: UIView?, shape: PreviewShape, items: [MenuItemSpec],
    reactions: [PaletteReaction], onChosen: @escaping (String) -> Void, onEnd: @escaping () -> Void
  ) {
    guard let window = source.window, let snapshot = source.snapshotView(afterScreenUpdates: false) else { return nil }
    self.source = source
    // An attachment that is not on screen, or has no size, is not lifted.
    if let attachment, attachment.window === window, !attachment.bounds.isEmpty, let copy = attachment.snapshotView(afterScreenUpdates: false) {
      self.attachment = attachment
      liftedAttachment = copy
    } else {
      self.attachment = nil
    }
    self.floor = floor?.window === window ? floor : nil
    self.window = window
    self.shape = shape
    self.reactions = reactions
    self.onChosen = onChosen
    self.onEnd = onEnd
    if !items.isEmpty {
      let card = MenuCard(items: items, width: min(MenuMetrics.width, window.bounds.width - 2 * edge))
      card.onChosen = { [weak self] key in
        self?.onChosen(key)
        // Reply opens the sheet over the page: the message stays lifted, to be given its place above the sheet (`hold`), not sent home.
        self?.finish(keepsMessage: key == "reply")
      }
      self.card = card
    }
    build(snapshot)
  }

  // MARK: Building

  private func build(_ snapshot: UIView) {
    let from = source.convert(source.bounds, to: window)
    home = from
    attachmentHome = attachment.map { $0.convert($0.bounds, to: window) }
    overlay.frame = window.bounds
    overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    overlay.accessibilityViewIsModal = true
    dim.frame = overlay.bounds
    dim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    dim.backgroundColor = UIColor.black.withAlphaComponent(0)
    overlay.addSubview(dim)
    let tap = UITapGestureRecognizer(target: self, action: #selector(tappedOutside))
    tap.delegate = outside
    overlay.addGestureRecognizer(tap)

    lifted.frame = from
    snapshot.frame = lifted.bounds
    lifted.addSubview(snapshot)
    let mask = CAShapeLayer()
    mask.path = roundedPath(lifted.bounds, shape).cgPath
    lifted.layer.mask = mask
    overlay.addSubview(lifted)
    if let attachment, let copy = liftedAttachment {
      copy.frame = attachment.convert(attachment.bounds, to: window)
      overlay.addSubview(copy)
    }
  }

  /**
   * The palette: a capsule of the reactions, each as wide as a touch target, in the card's own glass over a blur.
   * Clear glass lets the message behind it read through (AD4-2); the page is only dimmed, never blurred, so the
   * blur under the glass is what turns whatever lies under the capsule into tone, as the card's size does for it.
   */
  private func makePalette() -> UIView {
    let holder = UIView()
    let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    blur.layer.cornerCurve = .continuous
    blur.clipsToBounds = true
    blur.translatesAutoresizingMaskIntoConstraints = false
    let capsule = UIVisualEffectView(effect: UIGlassEffect(style: .regular))
    capsule.cornerConfiguration = .capsule()
    capsule.translatesAutoresizingMaskIntoConstraints = false
    holder.addSubview(blur)
    holder.addSubview(capsule)
    for view in [blur, capsule] {
      NSLayoutConstraint.activate([
        view.leadingAnchor.constraint(equalTo: holder.leadingAnchor),
        view.trailingAnchor.constraint(equalTo: holder.trailingAnchor),
        view.topAnchor.constraint(equalTo: holder.topAnchor),
        view.bottomAnchor.constraint(equalTo: holder.bottomAnchor),
      ])
    }
    blur.layer.cornerRadius = paletteHeight / 2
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
    return holder
  }

  /** The key of the palette's last button, which opens the picker of every emoji: a control, not a reaction (C150). */
  private let moreKey = "react:more"

  private func makeButton(_ reaction: PaletteReaction) -> UIButton {
    var configuration = UIButton.Configuration.plain()
    if reaction.key == moreKey {
      // A system `plus` in the secondary label tone, about 0.6 of an emoji's height, in a quiet circle: it reads as a control beside the emoji.
      configuration.image = UIImage(
        systemName: "plus", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .medium))
      configuration.baseForegroundColor = .secondaryLabel
      configuration.contentInsets = .zero
      configuration.background.cornerRadius = 16
      configuration.background.backgroundInsets = NSDirectionalEdgeInsets(top: 6, leading: 6, bottom: 6, trailing: 6)
      configuration.background.backgroundColor = UIColor.label.withAlphaComponent(0.08)
    } else {
      configuration.attributedTitle = AttributedString(
        reaction.emoji, attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 28)]))
      configuration.contentInsets = .zero
      configuration.background.cornerRadius = 22
      configuration.background.backgroundColor = reaction.picked ? UIColor.label.withAlphaComponent(0.12) : .clear
    }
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

  /** Where the attachment stands with the message lifted to `message`: it keeps its place on the message, scaled with it. */
  private func liftedFrame(of piece: UIView, from: CGRect, message: CGRect) -> CGRect {
    let own = piece.convert(piece.bounds, to: window)
    return CGRect(
      x: message.minX + (own.minX - from.minX) * lift, y: message.minY + (own.minY - from.minY) * lift,
      width: own.width * lift, height: own.height * lift)
  }

  /** The lowest point the menu may reach: above the home indicator, and above the composer's dock where the screen has one (AD5-11). */
  private func bottomLimit() -> CGFloat {
    var limit = window.bounds.maxY - window.safeAreaInsets.bottom - 8
    if let floor, !floor.isHidden { limit = min(limit, floor.convert(floor.bounds, to: window).minY - 8) }
    return limit
  }

  /**
   * Where the message stands as lifted (larger, held inside the safe margin and the safe area), with the palette
   * above it and the card below it, under the attachment when it has one. Both align to the message's own edge, as
   * it is drawn lifted, not as it was laid out: its leading edge for another person's message and its trailing edge
   * for the person's own, as the system aligns its menu to the preview (AD4-2). The whole group, message, palette,
   * attachment and card, stays between the bar and the dock: the preview and the palette move up for it, as the
   * system's menu does, when the card would reach the composer (AD5-11).
   */
  private func placed() -> (message: CGRect, palette: CGRect, card: CGRect, attachment: CGRect?) {
    let from = source.convert(source.bounds, to: window)
    let size = CGSize(width: from.width * lift, height: from.height * lift)
    let paletteSize = reactions.isEmpty
      ? CGSize.zero
      : CGSize(width: min(CGFloat(reactions.count) * 44 + 12, window.bounds.width - 2 * edge), height: paletteHeight)
    let above = reactions.isEmpty ? 0 : paletteSize.height + gap
    let cardSize = card?.fittedSize() ?? .zero
    // How far the attachment reaches past the message, as lifted: under it, and to either side.
    let reach = attachment.map { liftedFrame(of: $0, from: from, message: CGRect(origin: .zero, size: size)) }
    let hang = max(0, (reach?.maxY ?? 0) - size.height)
    let lead = min(0, reach?.minX ?? 0)
    let trail = max(size.width, reach?.maxX ?? 0)
    let below = hang + (card == nil ? 0 : cardGap + cardSize.height)
    let top = topLimit() + 8 + above
    let bottom = bottomLimit()
    var y = max(from.midY - size.height / 2, top)
    let over = y + size.height + below - bottom
    if over > 0 { y = max(top, y - over) }
    var x = from.midX - size.width / 2
    if x + lead < edge { x = edge - lead } else if x + trail > window.bounds.maxX - edge { x = window.bounds.maxX - edge - trail }
    let message = CGRect(origin: CGPoint(x: x, y: y), size: size)
    let trailing = from.midX > window.bounds.midX
    func across(_ width: CGFloat) -> CGFloat {
      let at = trailing ? message.maxX - width : message.minX
      return min(max(at, edge), window.bounds.maxX - edge - width)
    }
    let attached = attachment.map { liftedFrame(of: $0, from: from, message: message) }
    return (
      message,
      CGRect(x: across(paletteSize.width), y: message.minY - gap - paletteSize.height, width: paletteSize.width, height: paletteSize.height),
      CGRect(x: across(cardSize.width), y: message.maxY + hang + cardGap, width: cardSize.width, height: cardSize.height),
      attached
    )
  }

  // MARK: Showing and ending

  func show() {
    source.alpha = 0
    attachment?.alpha = 0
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
    outside.palette = palette
    outside.card = card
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
      self.lifted.transform = CGAffineTransform(scaleX: self.lift, y: self.lift)
      self.lifted.center = CGPoint(x: at.message.midX, y: at.message.midY)
      if let copy = self.liftedAttachment, let place = at.attachment {
        copy.transform = CGAffineTransform(scaleX: self.lift, y: self.lift)
        copy.center = CGPoint(x: place.midX, y: place.midY)
      }
      for view in shown {
        view.alpha = 1
        view.transform = .identity
      }
    }
  }

  @objc private func tappedOutside() { finish() }

  /** The menu is done: the message goes back to its place and the content shows again; or stays lifted for the reply sheet (`keepsMessage`). */
  func finish(keepsMessage: Bool = false) {
    guard !ended else { return }
    ended = true
    if keepsMessage {
      keep()
      return
    }
    let from = source.convert(source.bounds, to: window)
    UIView.animate(
      withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: []
    ) {
      self.dim.backgroundColor = UIColor.black.withAlphaComponent(0)
      self.lifted.transform = .identity
      self.lifted.frame = from
      if let attachment = self.attachment, let copy = self.liftedAttachment {
        copy.transform = .identity
        copy.frame = attachment.convert(attachment.bounds, to: self.window)
      }
      for view in [self.palette, self.card] {
        view?.alpha = 0
        view?.transform = CGAffineTransform(scaleX: 0.7, y: 0.7)
      }
    } completion: { _ in
      self.teardown()
      self.onEnd()
    }
  }

  /**
   * Reply: the dim and the menu fade, and the message stays where it is lifted, bright, above the page's own dim, with the row it came from still
   * hidden under it, so the message is drawn once. The overlay takes no touch from here on. It ends in `release`.
   */
  private func keep() {
    keeping = true
    Self.holding = self
    overlay.isUserInteractionEnabled = false
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
      if let self, self.keeping, !self.given { self.release() }
    }
    UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut]) {
      for view in [self.palette, self.card] {
        view?.alpha = 0
        view?.transform = CGAffineTransform(scaleX: 0.7, y: 0.7)
      }
    }
    // The menu's own dim stays until the page's is on screen (`fadeDim`, the sheet's dim telling it as it mounts), so the page is dimmed
    // continuously from the menu to the sheet: it went first, to a clear page, and the sheet's came on in one frame, a few frames after the tap.
  }

  /** The page's own dim is on screen (it fades in): the menu's leaves over the same time. Nothing when the menu is not keeping its message. */
  func fadeDim() {
    guard keeping else { return }
    UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut]) {
      self.dim.backgroundColor = UIColor.black.withAlphaComponent(0)
    }
  }

  /** The reply sheet has a place for the message: its bottom edge `bottom` over the window's bottom. The message springs there and stays. */
  func hold(bottom: CGFloat) {
    guard keeping else { return }
    given = true
    let target = CGRect(
      x: home.minX, y: window.bounds.height - bottom - home.height, width: home.width, height: home.height)
    UIView.animate(
      withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: [.beginFromCurrentState]
    ) {
      self.lifted.transform = .identity
      self.lifted.frame = target
      if let copy = self.liftedAttachment, let place = self.attachmentHome {
        copy.transform = .identity
        copy.frame = place.offsetBy(dx: 0, dy: target.minY - self.home.minY)
      }
    }
  }

  /**
   * The sheet went: the row under the copy shows, and the copy fades off it. `now`: the screen is going (popped, covered), and the copy is gone
   * at once, since a fade of 0.2 s left it over the chat list for frames.
   */
  func release(now: Bool = false) {
    guard keeping else { return }
    keeping = false
    Self.holding = nil
    source.alpha = 1
    attachment?.alpha = 1
    if now {
      teardown()
      onEnd()
      return
    }
    UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut]) {
      self.dim.backgroundColor = UIColor.black.withAlphaComponent(0)
      self.lifted.alpha = 0
      self.liftedAttachment?.alpha = 0
    } completion: { _ in
      self.teardown()
      self.onEnd()
    }
  }

  /** At once, with no motion: the view left the screen. */
  func cancel() {
    // The row the copy was lifted from is replaced as the sheet opens (the bubble leaves its group), which is no reason to end the copy: `release` does.
    if keeping { return }
    guard !ended else { return }
    ended = true
    teardown()
    onEnd()
  }

  private func teardown() {
    source.alpha = 1
    attachment?.alpha = 1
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
