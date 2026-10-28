import ExpoModulesCore

/**
 * `apply()`: gives the navigation bar's stacked search field the system glass (`SearchGlass`). The search header calls it once
 * its bar is on screen and again when search starts or ends, because UIKit rebuilds the field's backing then. It returns how
 * many fields have the glass, so a caller can see that it took.
 */
public final class SearchGlassModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SearchGlass")

    AsyncFunction("apply") { () -> Int in
      SearchGlass.apply()
    }.runOnQueue(.main)
  }
}
