import ExpoModulesCore
import UIKit

/**
 * The conversation's soft edge under a bar, drawn with public API (C147, W4-EDGE-2, W4-EDGE-3); a second view of `ScrollEdgeModule`. iOS 26 draws its own
 * scroll edge effect under the bar for a scroll view, but the conversation's timeline is an inverted list, which React Native draws turned
 * upside down: the system's effect falls on the list's other edge and nothing is drawn under the bar (an interaction on either edge,
 * and the flip on the scroll view or on its parent, drew nothing). So this is a blur of the system's material under the bar: full
 * strength down to the controls' lower edge, then a progressive blur that fades to clear over `ramp`, with the page's tone dimming it
 * under the controls and fading with it.
 *
 * What the Simulator showed of an effect view, measured (W4-EDGE-3): a mask does not fade its blur (the whole effect shows wherever the mask has
 * any alpha, and stops on a straight line across the bubbles), and a view only a few points tall blurs only what is inside its own bounds, so a thin
 * band is a smear of streaks. So the strength is stepped by bands: each band is a taller effect view (the band and a margin of the blur's reach
 * either side, so what it blurs is there) cut to its band by an opaque rectangular mask, at a part of the material's blur (a paused
 * `UIViewPropertyAnimator`, the public way to part of an effect), falling from the full material at the controls' edge to nothing at the
 * clear end by a cube (a band's radius is the cube of its distance from the clear end, so the last bands, which meet crisp text, blur by a fraction of a point and
 * the steps that are large are those between strong blurs, which hide them). With Reduce Transparency the system makes the
 * material solid, which is its own fallback. `from` "bottom" mirrors it for the composer's edge at the screen's bottom.
 */

/** A view whose layer is a gradient: the dimming. */
private final class GradientView: UIView {
  override class var layerClass: AnyClass { CAGradientLayer.self }
  var gradient: CAGradientLayer { layer as! CAGradientLayer }

  /** Sets the gradient's stops, top to bottom: (place 0...1, alpha). */
  func set(_ stops: [(CGFloat, CGFloat)], color: UIColor) {
    gradient.colors = stops.map { color.withAlphaComponent($0.1).cgColor }
    gradient.locations = stops.map { NSNumber(value: Double($0.0)) }
    gradient.startPoint = CGPoint(x: 0.5, y: 0)
    gradient.endPoint = CGPoint(x: 0.5, y: 1)
  }
}

/**
 * One band of the blur: an effect view at `fraction` of the material's blur, which a paused animator holds (the view's effect is animated
 * from none to the material and stopped part of the way).
 */
private final class BlurBand {
  let view = UIVisualEffectView(effect: nil)
  /** The opaque rectangle that cuts the band out of its effect view: coverage only, since the blur is not faded by it. */
  let cut = UIView()
  private let fraction: CGFloat
  private var animator: UIViewPropertyAnimator?

  init(fraction: CGFloat) {
    self.fraction = fraction
    cut.backgroundColor = .black
    view.mask = cut
  }

  deinit { release() }

  /** Holds the effect at this band's part of the material; again after the app has been in the background, which resets it. */
  func hold() {
    release()
    let material = UIBlurEffect(style: .systemThinMaterial)
    guard fraction < 1 else {
      view.effect = material
      return
    }
    view.effect = nil
    let animator = UIViewPropertyAnimator(duration: 1, curve: .linear) { [weak view] in view?.effect = material }
    animator.pausesOnCompletion = true
    animator.fractionComplete = fraction
    self.animator = animator
  }

  /** Ends the animator: one left active when its view is gone crashes. */
  func release() {
    animator?.stopAnimation(true)
    animator = nil
  }
}

final class BarBlurView: ExpoView {
  var fromBottom = false
  var solid: CGFloat = 54
  var ramp: CGFloat = 34
  var tone: UIColor = .systemBackground
  /** How many bands the ramp is cut into. */
  private static let steps = 10
  /** How far an effect view reaches past its band: the material's blur radius is about this, and a blur sees only what is inside its own bounds. */
  private static let reach: CGFloat = 28
  /** The full blur first, then the ramp's bands from the strong end to the clear end. */
  private let bands: [BlurBand] = [BlurBand(fraction: 1)]
    + (0..<BarBlurView.steps).map { BlurBand(fraction: pow(1 - CGFloat($0 + 1) / CGFloat(BarBlurView.steps + 1), 3)) }
  private let dim = GradientView()
  private var active: NSObjectProtocol?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    clipsToBounds = false
    for band in bands { addSubview(band.view) }
    addSubview(dim)
    active = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in self?.holdBands() }
  }

  deinit {
    if let active { NotificationCenter.default.removeObserver(active) }
    for band in bands { band.release() }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil { holdBands() } else { for band in bands { band.release() } }
  }

  private func holdBands() {
    guard window != nil else { return }
    for band in bands { band.hold() }
  }

  /** The bands are held again once, after the first layout with a size: held before it, the parts of the effect did not take and every band drew the full blur. */
  private var laidOut = false

  override func layoutSubviews() {
    super.layoutSubviews()
    if !laidOut, !bounds.isEmpty, window != nil {
      laidOut = true
      DispatchQueue.main.async { [weak self] in self?.holdBands() }
    }
    let height = max(bounds.height, 1)
    let scale = max(window?.screen.scale ?? UIScreen.main.scale, 1)
    func pixel(_ value: CGFloat) -> CGFloat { (value * scale).rounded() / scale }
    let length = min(max(ramp, 0), height)
    let full = height - length
    let each = length / CGFloat(Self.steps)
    // The band's place from the screen's edge inward: the full blur, then each band of the ramp, a pixel into the next so no seam shows between them.
    for (index, band) in bands.enumerated() {
      let start = pixel(index == 0 ? 0 : full + CGFloat(index - 1) * each)
      let end = pixel(index == 0 ? full : full + CGFloat(index) * each)
      let size = end - start + (index == Self.steps ? 0 : 1 / scale)
      let from = fromBottom ? height - start - size : start
      // The effect view reaches the blur's own reach beyond the band, so what it blurs is inside its bounds.
      let top = from - Self.reach
      let reached = CGRect(x: 0, y: top, width: bounds.width, height: size + 2 * Self.reach)
      band.view.frame = reached
      band.cut.frame = CGRect(x: 0, y: Self.reach, width: bounds.width, height: size)
    }
    // Dimmed hard under the status bar, dimmed less under the controls, and gone with the blur at the ramp's end.
    let solidAt = min(solid / height, 1)
    let fullTo = full / height
    let edge = min(solidAt + 12 / height, fullTo)
    dim.frame = bounds
    var stops: [(CGFloat, CGFloat)] = [(0, 0.94), (solidAt, 0.94), (edge, 0.7), (fullTo, 0.7), (1, 0)]
    if fromBottom { stops = stops.reversed().map { (1 - $0.0, $0.1) } }
    dim.set(stops, color: tone)
  }
}
