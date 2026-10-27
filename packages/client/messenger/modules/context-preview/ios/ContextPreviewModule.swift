import ExpoModulesCore
import UIKit

/**
 * One action of the menu: its key, its title, an SF Symbol or an emoji, whether it is drawn
 * destructive, dimmed (disabled) or marked as picked, its second line, and the group it belongs to.
 * Neighbouring actions with one group are one inline section of the menu, under the group's title
 * when it has one; a section whose actions all have an emoji is a palette: one row of emoji.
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
}

/** The four corner radii of the lifted content, in points: a bubble's own, its tail corner tighter than the rest. */
struct PreviewCorners: Record {
  @Field var topLeft: Double = 0
  @Field var topRight: Double = 0
  @Field var bottomRight: Double = 0
  @Field var bottomLeft: Double = 0
}

/**
 * The long-press menu of a message (UL-07b, UL-38): the system's context menu over the view's first
 * child, which is lifted as a still copy with no shadow, no background and its own four corner radii,
 * while the child itself stays hidden so it is not drawn twice (AD0-20). Its actions are inline
 * sections (a group, under its title), a palette of emoji for the reactions (AD0-21), a picked mark,
 * disabled items and a second line per item.
 */
public final class ContextPreviewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ContextPreview")

    View(ContextPreviewView.self) {
      Events("onActionChosen")

      Prop("actions") { (view: ContextPreviewView, actions: [ContextAction]) in
        view.actions = actions
      }

      Prop("cornerRadii") { (view: ContextPreviewView, radii: PreviewCorners) in
        view.corners = radii
      }
    }
  }
}
