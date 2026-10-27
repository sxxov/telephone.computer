import UIKit

/**
 * The menu below a lifted message, drawn by the app (`MenuPresentation`): a glass card of rows in the
 * system menu's look, each its SF Symbol and words, a second line, red when it loses something, dimmed
 * when disabled, ticked when picked; the rows of one group are a section, set apart from the next by a
 * hairline, under their title when they have one. Every row is a control a screen reader reads by its words.
 */
final class MenuCard: UIVisualEffectView {
  var onChosen: ((String) -> Void)?

  private let stack = UIStackView()
  private let width: CGFloat

  init(items: [MenuItemSpec], width: CGFloat) {
    self.width = width
    super.init(effect: UIGlassEffect(style: .regular))
    cornerConfiguration = .corners(radius: .fixed(24))
    stack.axis = .vertical
    stack.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.widthAnchor.constraint(equalToConstant: width),
      stack.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
      stack.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 6),
      stack.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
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
    var group: String?
    for (index, item) in items.enumerated() {
      if index > 0, item.group != group {
        stack.addArrangedSubview(MenuDivider())
      }
      if item.group != group || index == 0, let title = item.groupTitle, !title.isEmpty {
        stack.addArrangedSubview(MenuSectionTitle(title))
      }
      group = item.group
      let row = MenuRow(item)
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
    line.backgroundColor = .separator
    line.translatesAutoresizingMaskIntoConstraints = false
    addSubview(line)
    NSLayoutConstraint.activate([
      line.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18),
      line.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18),
      line.centerYAnchor.constraint(equalTo: centerYAnchor),
      line.heightAnchor.constraint(equalToConstant: 0.5),
      heightAnchor.constraint(equalToConstant: 10),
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
      label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18),
      label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18),
      label.topAnchor.constraint(equalTo: topAnchor, constant: 10),
      label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -4),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}

/** One row of the card. */
private final class MenuRow: UIControl {
  private let tint: UIColor

  init(_ item: MenuItemSpec) {
    tint = item.destructive ? .systemRed : .label
    super.init(frame: .zero)
    isEnabled = !item.disabled
    isAccessibilityElement = true
    alpha = item.disabled ? 0.4 : 1
    accessibilityLabel = [item.title, item.detail].compactMap { $0 }.joined(separator: ", ")
    accessibilityTraits = item.disabled ? [.button, .notEnabled] : .button

    let icon = UIImageView(image: item.systemImage.flatMap { UIImage(systemName: $0) })
    icon.tintColor = tint
    icon.contentMode = .center
    icon.setContentHuggingPriority(.required, for: .horizontal)
    icon.widthAnchor.constraint(equalToConstant: 28).isActive = true

    let title = UILabel()
    title.text = item.title
    title.font = .preferredFont(forTextStyle: .body)
    title.adjustsFontForContentSizeCategory = true
    title.textColor = tint
    title.numberOfLines = 0

    let words = UIStackView(arrangedSubviews: [title])
    words.axis = .vertical
    if let detail = item.detail {
      let line = UILabel()
      line.text = detail
      line.font = .preferredFont(forTextStyle: .footnote)
      line.adjustsFontForContentSizeCategory = true
      line.textColor = .secondaryLabel
      words.addArrangedSubview(line)
    }

    let check = UIImageView(image: item.picked ? UIImage(systemName: "checkmark") : nil)
    check.tintColor = tint
    let row = UIStackView(arrangedSubviews: [icon, words, check])
    row.axis = .horizontal
    row.alignment = .center
    row.spacing = 12
    row.isUserInteractionEnabled = false
    row.translatesAutoresizingMaskIntoConstraints = false
    addSubview(row)
    NSLayoutConstraint.activate([
      row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18),
      row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18),
      row.topAnchor.constraint(equalTo: topAnchor, constant: 11),
      row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -11),
      heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override var isHighlighted: Bool {
    didSet { backgroundColor = isHighlighted ? UIColor.label.withAlphaComponent(0.08) : .clear }
  }
}
