import ExpoModulesCore
import UIKit

/**
 * One action of the menu: its key, its title, an SF Symbol or an emoji, whether it is drawn
 * destructive, dimmed (disabled) or marked as picked, its second line, and the group it belongs to.
 * An action with an emoji is a reaction of the palette above the lifted message; the others are
 * the menu's items, where neighbours with one group are one inline section, under the group's title
 * when it has one.
 */
struct ContextAction: Record {
  @Field var key: String = ""
  @Field var title: String = ""
  @Field var systemImage: String?
  @Field var emoji: String?
  @Field var destructive: Bool = false
  @Field var disabled: Bool = false
  @Field var picked: Bool = false
  @Field var detail: String?
  @Field var group: String?
  @Field var groupTitle: String?

  /** Whether this is a reaction of the palette. */
  var isReaction: Bool { !(emoji ?? "").isEmpty }

  var item: MenuItemSpec {
    MenuItemSpec(
      key: key, title: title, systemImage: systemImage, destructive: destructive, disabled: disabled,
      picked: picked, detail: detail, group: group, groupTitle: groupTitle)
  }

  var reaction: PaletteReaction {
    PaletteReaction(key: key, emoji: emoji ?? "", title: title, picked: picked)
  }
}

/** The four corner radii of the lifted content, in points: a bubble's own, its tail corner tighter than the rest. */
struct PreviewCorners: Record {
  @Field var topLeft: Double = 0
  @Field var topRight: Double = 0
  @Field var bottomRight: Double = 0
  @Field var bottomLeft: Double = 0

  var shape: PreviewShape {
    PreviewShape(
      topLeft: CGFloat(topLeft), topRight: CGFloat(topRight), bottomRight: CGFloat(bottomRight),
      bottomLeft: CGFloat(bottomLeft))
  }
}

/**
 * The long-press menu of a message (UL-07b, UL-38, UL-49, UL-52): the app's content is dimmed as the
 * system dims it, the message is lifted as a still copy with no shadow, no background and its own
 * four corner radii while the message itself stays hidden so it is not drawn twice (AD0-20), the
 * reactions are a glass capsule directly above it (AD2-12) and the menu, in the system menu's
 * measures, opens directly below it, its actions inline sections (a group, under its title), a
 * picked mark, disabled items and a second line per item. What lies with the message (its reactions'
 * capsule) is lifted with it and hidden with it (AD5-9), and the menu stays clear of the composer's
 * dock (AD5-11): both are views the screen names by their `nativeID`.
 */
public final class ContextPreviewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ContextPreview")

    // The message of a menu whose Reply opened the sheet: given its place above the sheet, and let go when the sheet goes (W4-SHEET-3).
    Function("holdMessage") { (bottom: Double) in
      DispatchQueue.main.async { MenuPresentation.holding?.hold(bottom: CGFloat(bottom)) }
    }
    Function("holdsMessage") { () -> Bool in MenuPresentation.holding != nil }
    // The page's own dim is on screen: the menu's leaves as it comes on, so the page is dimmed continuously (W4-SHEET-4).
    Function("fadeDim") {
      DispatchQueue.main.async { MenuPresentation.holding?.fadeDim() }
    }
    Function("releaseMessage") { (now: Bool) in
      DispatchQueue.main.async { MenuPresentation.holding?.release(now: now) }
    }

    View(ContextPreviewView.self) {
      Events("onActionChosen")

      Prop("actions") { (view: ContextPreviewView, actions: [ContextAction]) in
        view.actions = actions
      }

      Prop("cornerRadii") { (view: ContextPreviewView, radii: PreviewCorners) in
        view.corners = radii
      }

      Prop("attachedId") { (view: ContextPreviewView, id: String?) in
        view.attachedId = id
      }

      Prop("clearOfId") { (view: ContextPreviewView, id: String?) in
        view.clearOfId = id
      }
    }
  }
}
