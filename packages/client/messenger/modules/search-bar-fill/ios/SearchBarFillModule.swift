import ExpoModulesCore
import UIKit

/**
 * An observer of the screen's navigation bar search field (UL-45, AD1-26, AD1-1). The bar's field takes the
 * app's fill (`barTintColor`), but the system draws its own glass over a field when search starts and when a
 * scrolled page pins it under the bar, so scrolled text read through a rimmed capsule. This view draws nothing.
 * It finds its screen's `UISearchController` and gives the field the app's fill each time the system changes it:
 * on the field's own `backgroundColor` changes and on the controller's presenting and dismissing, never from a
 * timer.
 */
public final class SearchBarFillModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SearchBarFill")

    View(SearchBarFillView.self) {
      Prop("fill") { (view: SearchBarFillView, fill: UIColor) in
        view.fill = fill
      }

      OnViewDidUpdateProps { view in
        view.attach()
      }
    }
  }
}

final class SearchBarFillView: ExpoView {
  /** The fill the field keeps, in both appearances (a dynamic colour). */
  var fill: UIColor?
  private weak var controller: UISearchController?
  private var observations: [NSKeyValueObservation] = []
  private var watcher: SearchControllerWatcher?
  private var applying = false
  /** How many times the screen was searched without finding its search controller: a screen without one is not searched for ever. */
  private var misses = 0

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      detach()
      return
    }
    misses = 0
    attach()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    // The header attaches the controller to the screen's navigation item when it is mounted, which may be after this view: look again on the first layouts.
    if controller == nil, window != nil, misses < 8 { attach() }
  }

  func attach() {
    guard window != nil else { return }
    guard let found = screenSearchController() else {
      misses += 1
      return
    }
    if found !== controller {
      detach()
      controller = found
      let field = found.searchBar.searchTextField
      observations = [
        field.observe(\.backgroundColor, options: [.new]) { [weak self] _, _ in self?.apply() },
      ]
      if found.delegate == nil {
        let next = SearchControllerWatcher { [weak self] in self?.apply() }
        found.delegate = next
        watcher = next
      }
    }
    apply()
  }

  private func detach() {
    observations.removeAll()
    if let held = watcher, controller?.delegate === held { controller?.delegate = nil }
    watcher = nil
    controller = nil
  }

  /** The field is the app's fill: set when it is anything else, so the system's own is drawn over for no longer than a change. */
  private func apply() {
    guard !applying, let fill, let field = controller?.searchBar.searchTextField else { return }
    guard field.backgroundColor !== fill else { return }
    applying = true
    field.backgroundColor = fill
    applying = false
  }

  /** The search controller of the screen this view is on: the navigation item of the nearest view controller above it that holds one. */
  private func screenSearchController() -> UISearchController? {
    var responder: UIResponder? = self
    while let next = responder?.next {
      if let screen = next as? UIViewController, let found = screen.navigationItem.searchController {
        return found
      }
      responder = next
    }
    return nil
  }
}

/** The controller's own moves: the system draws its glass as search presents and dismisses, and the field is the app's again at each. */
final class SearchControllerWatcher: NSObject, UISearchControllerDelegate {
  private let changed: () -> Void

  init(changed: @escaping () -> Void) {
    self.changed = changed
  }

  func willPresentSearchController(_ searchController: UISearchController) { changed() }
  func didPresentSearchController(_ searchController: UISearchController) { changed() }
  func willDismissSearchController(_ searchController: UISearchController) { changed() }
  func didDismissSearchController(_ searchController: UISearchController) { changed() }
}
