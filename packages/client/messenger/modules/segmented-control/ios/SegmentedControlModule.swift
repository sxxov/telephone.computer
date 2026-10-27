import ExpoModulesCore
import UIKit

/** One choice of the control: the key it reports and the title it shows. */
struct Segment: Record {
  @Field var key: String = ""
  @Field var title: String = ""
}

/**
 * The system segmented control (UL-38). SwiftUI's segmented picker draws its titles in a fixed
 * 13 pt font that ignores both the text size and any font modifier, so at the larger text sizes
 * the control's labels were the smallest text on the page (AD0-75). This view is the same
 * `UISegmentedControl` (its sliding glass thumb included) with a title font the app sets at the
 * text size now on the device. The titles keep the system's weights: the chosen one in the weight
 * the app names (semibold), every other one regular (AD2-3).
 */
public final class SegmentedControlModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SegmentedControl")

    // What this build's view does with `fontWeight`: it is the chosen title's, every other title regular (AD2-3). An
    // earlier build drew every title in it, and the app then keeps the size and weight it asked of that one.
    Constants(["systemWeights": true])

    View(SegmentedControlView.self) {
      Events("onSegmentChosen")

      Prop("segments") { (view: SegmentedControlView, segments: [Segment]) in
        view.segments = segments
      }

      Prop("selected") { (view: SegmentedControlView, key: String) in
        view.selected = key
      }

      Prop("fontSize") { (view: SegmentedControlView, size: Double) in
        view.fontSize = CGFloat(size)
      }

      // The chosen title's weight; the others are regular, as the system draws them.
      Prop("fontWeight") { (view: SegmentedControlView, weight: String) in
        view.fontWeight = weight
      }

      Prop("scheme") { (view: SegmentedControlView, scheme: String) in
        view.overrideUserInterfaceStyle = scheme == "dark" ? .dark : .light
      }

      OnViewDidUpdateProps { view in
        view.reload()
      }
    }
  }
}

final class SegmentedControlView: ExpoView {
  let onSegmentChosen = EventDispatcher()
  var segments: [Segment] = []
  var selected = ""
  var fontSize: CGFloat = 13
  var fontWeight = "semibold"

  private let control = UISegmentedControl()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addSubview(control)
    control.addTarget(self, action: #selector(chosen), for: .valueChanged)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    control.frame = bounds
  }

  /** The control as the props now say: the segments, the chosen one and the title font. */
  func reload() {
    if control.numberOfSegments != segments.count || titles != segments.map(\.title) {
      control.removeAllSegments()
      for (index, segment) in segments.enumerated() {
        control.insertSegment(withTitle: segment.title, at: index, animated: false)
      }
    }
    control.selectedSegmentIndex = segments.firstIndex { $0.key == selected } ?? UISegmentedControl.noSegment
    let chosen = UIFont.systemFont(ofSize: fontSize, weight: weight)
    let others = UIFont.systemFont(ofSize: fontSize, weight: .regular)
    control.setTitleTextAttributes([.font: others], for: .normal)
    control.setTitleTextAttributes([.font: chosen], for: .selected)
    setNeedsLayout()
  }

  private var titles: [String] {
    (0..<control.numberOfSegments).map { control.titleForSegment(at: $0) ?? "" }
  }

  private var weight: UIFont.Weight {
    switch fontWeight {
    case "bold": return .bold
    case "semibold": return .semibold
    case "medium": return .medium
    default: return .regular
    }
  }

  @objc private func chosen() {
    let index = control.selectedSegmentIndex
    guard index >= 0, index < segments.count else { return }
    onSegmentChosen(["key": segments[index].key])
  }
}
