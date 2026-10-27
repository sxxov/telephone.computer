import UIKit

/**
 * The menu below a lifted message, drawn by the app (`MenuPresentation`): a glass card of rows in the
 * system menu's look, each its SF Symbol and words, a second line, red when it loses something, dimmed
 * when disabled, ticked when picked; the rows of one group are a section, set apart from the next by a
 * line, under their title when they have one. Every row is a control a screen reader reads by its words.
 *
 * Its measures are the system menu's on iOS 27, taken from a frame of the system's own menu on the
 * simulator (UL-52, AD2-12): 250 wide, corners 32, rows 42 tall with the symbol's column centred 40 in
 * and the words 65 in, a section's line 24 in from each side with 10.5 above and below it, and 10 above
 * the first row and below the last; a disabled row at 32% of its colour; a ticked row's check in the
 * symbol's column.
 */
enum MenuMetrics {
  static let width: CGFloat = 250
  static let radius: CGFloat = 32
  static let rowHeight: CGFloat = 42
  static let edge: CGFloat = 26
  static let symbolColumn: CGFloat = 28
  static let symbolGap: CGFloat = 11
  static let sectionInset: CGFloat = 24
  static let sectionGap: CGFloat = 22
  static let cardPadding: CGFloat = 10
  static let disabledAlpha: CGFloat = 0.32
  /** The check of a picked row: about 10 pt wide and a little heavier than a symbol, as the system draws it. */
  static let checkConfiguration = UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold)
  /** The system's line pitch for the words of an item at the body size, 20 pt (an item of several lines sets them closer than a label does). */
  static let linePitch: CGFloat = 20
  /** Between an item's words and its second line. */
  static let detailGap: CGFloat = 2.7
  /** A menu whose rows carry no symbol, only a check on the picked one, keeps a narrow column for it: the check centred 27 in and the words 43 in (AD4-14). */
  static let checkEdge: CGFloat = 21
  static let checkColumn: CGFloat = 12
  static let checkGap: CGFloat = 10
  /**
   * A section's title sits right under the divider's own room (the system's "Memories" is 20 pt under the line, its
   * words 11 pt below it) and leaves 13 pt above the first item: the title's 9 pt higher than a 10 above and 4 below
   * would put it, with the first item where it was (AD4-14, measured on the system's menu, UL-56 harness).
   */
  static let titleAbove: CGFloat = 1
  static let titleBelow: CGFloat = 13
}
final class MenuCard: UIVisualEffectView {
  var onChosen: ((String) -> Void)?

  private let stack = UIStackView()
  private let width: CGFloat

  init(items: [MenuItemSpec], width: CGFloat) {
    self.width = width
    super.init(effect: UIGlassEffect(style: .regular))
    cornerConfiguration = .corners(radius: .fixed(MenuMetrics.radius))
    stack.axis = .vertical
    stack.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.widthAnchor.constraint(equalToConstant: width),
      stack.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
      stack.topAnchor.constraint(equalTo: contentView.topAnchor, constant: MenuMetrics.cardPadding),
      stack.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -MenuMetrics.cardPadding),
    ])
    build(items)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /** The card's size at its width: its rows laid out. */
  func fittedSize() -> CGSize {
    let size = contentView.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize)
    return CGSize(width: width, height: size.height)
  }

  private func build(_ items: [MenuItemSpec]) {
    // No row has a symbol: the leading column is the check's alone, as the system's own menu sets it.
    let checksOnly = items.allSatisfy { $0.systemImage == nil }
    var group: String?
    for (index, item) in items.enumerated() {
      if index > 0, item.group != group {
        stack.addArrangedSubview(MenuDivider())
      }
      if item.group != group || index == 0, let title = item.groupTitle, !title.isEmpty {
        stack.addArrangedSubview(MenuSectionTitle(title))
      }
      group = item.group
      let row = MenuRow(item, checksOnly: checksOnly)
      row.addAction(UIAction { [weak self] _ in self?.onChosen?(item.key) }, for: .touchUpInside)
      stack.addArrangedSubview(row)
    }
  }
}

/** The line that sets one section of the card apart from the next, with room around it. */
private final class MenuDivider: UIView {
  override init(frame: CGRect) {
    super.init(frame: frame)
    let line = UIView()
    line.backgroundColor = UIColor.label.withAlphaComponent(0.08)
    line.translatesAutoresizingMaskIntoConstraints = false
    addSubview(line)
    NSLayoutConstraint.activate([
      line.leadingAnchor.constraint(equalTo: leadingAnchor, constant: MenuMetrics.sectionInset),
      line.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -MenuMetrics.sectionInset),
      line.centerYAnchor.constraint(equalTo: centerYAnchor),
      line.heightAnchor.constraint(equalToConstant: 1),
      heightAnchor.constraint(equalToConstant: MenuMetrics.sectionGap),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}

/** A section's title: the system's small secondary words above its rows. */
private final class MenuSectionTitle: UIView {
  init(_ title: String) {
    super.init(frame: .zero)
    let label = UILabel()
    label.text = title
    label.font = .preferredFont(forTextStyle: .footnote)
    label.textColor = .secondaryLabel
    label.translatesAutoresizingMaskIntoConstraints = false
    addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: MenuMetrics.edge),
      label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -MenuMetrics.edge),
      label.topAnchor.constraint(equalTo: topAnchor, constant: MenuMetrics.titleAbove),
      label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -MenuMetrics.titleBelow),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}

/** One row of the card. */
private final class MenuRow: UIControl {
  private let tint: UIColor

  init(_ item: MenuItemSpec, checksOnly: Bool) {
    tint = item.destructive ? .systemRed : .label
    super.init(frame: .zero)
    isEnabled = !item.disabled
    isAccessibilityElement = true
    alpha = item.disabled ? MenuMetrics.disabledAlpha : 1
    accessibilityLabel = [item.title, item.detail].compactMap { $0 }.joined(separator: ", ")
    accessibilityTraits = item.disabled ? [.button, .notEnabled] : .button

    // The symbol's column holds the row's symbol, or the check of a picked row: the system draws it there, at the leading edge.
    let symbol = item.picked ? UIImage(systemName: "checkmark", withConfiguration: MenuMetrics.checkConfiguration) : item.systemImage.flatMap { UIImage(systemName: $0) }
    let icon = UIImageView(image: symbol)
    icon.tintColor = tint
    icon.contentMode = .center
    icon.setContentHuggingPriority(.required, for: .horizontal)
    icon.widthAnchor.constraint(equalToConstant: checksOnly ? MenuMetrics.checkColumn : MenuMetrics.symbolColumn).isActive = true

    let title = UILabel()
    let titleFont = UIFont.preferredFont(forTextStyle: .body)
    title.font = titleFont
    title.adjustsFontForContentSizeCategory = true
    title.textColor = tint
    title.numberOfLines = 0
    // The system sets an item's lines 20 pt apart at the body size, closer than a label's own pitch.
    // A label adds the font's own leading to the height it is given, so that much less is asked for.
    let pitch = MenuMetrics.linePitch * titleFont.pointSize / 17 - titleFont.leading
    let paragraph = NSMutableParagraphStyle()
    paragraph.minimumLineHeight = pitch
    paragraph.maximumLineHeight = pitch
    title.attributedText = NSAttributedString(string: item.title, attributes: [.paragraphStyle: paragraph, .font: titleFont, .foregroundColor: tint])

    let words = UIStackView(arrangedSubviews: [title])
    words.axis = .vertical
    // The system keeps a second line 2.7 pt further under the words than a stack would (measured, UL-56).
    words.spacing = MenuMetrics.detailGap
    if let detail = item.detail {
      let line = UILabel()
      line.text = detail
      line.font = .preferredFont(forTextStyle: .footnote)
      line.adjustsFontForContentSizeCategory = true
      line.textColor = .secondaryLabel
      words.addArrangedSubview(line)
    }

    let row = UIStackView(arrangedSubviews: [icon, words])
    row.axis = .horizontal
    row.alignment = .center
    row.spacing = checksOnly ? MenuMetrics.checkGap : MenuMetrics.symbolGap
    row.isUserInteractionEnabled = false
    row.translatesAutoresizingMaskIntoConstraints = false
    addSubview(row)
    NSLayoutConstraint.activate([
      row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: checksOnly ? MenuMetrics.checkEdge : MenuMetrics.edge),
      row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -MenuMetrics.edge),
      row.topAnchor.constraint(equalTo: topAnchor, constant: 10),
      row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -10),
      heightAnchor.constraint(greaterThanOrEqualToConstant: MenuMetrics.rowHeight),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override var isHighlighted: Bool {
    didSet { backgroundColor = isHighlighted ? UIColor.label.withAlphaComponent(0.08) : .clear }
  }

  /** A screen reader's double tap, and an automated tap by name, choose the row as a touch does. */
  override func accessibilityActivate() -> Bool {
    guard isEnabled else { return false }
    sendActions(for: .touchUpInside)
    return true
  }
}
