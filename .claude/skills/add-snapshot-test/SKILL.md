---
name: add-snapshot-test
description: Snapshot a design system component's board or a feature screen (L3) as images in light, dark and the largest text, by Roborazzi on Android, which audits each image's accessibility too (ATF), and swift-snapshot-testing in the catalogue app on iOS, which snapshots boards and screens and audits nothing yet. Use when a component or screen is added or its look changes, when an audit fails, and to re-record images for the art director.
---

# Snapshot a component

## Steps
1. Write the component's board on both platforms, sample for sample: each state it takes, on the surface it sits on,
   titled by what it shows. Build its rows from the core's generated types, never a copy of their fields.
2. Android: a `private` preview in the component's file under `@BoardPreviews`, drawing `Board(Page.<Surface>)` of
   `Sample`s. Roborazzi's scanner finds every preview in the module's package, so nothing lists it. A feature
   screen's preview is under `@ScreenPreviews` instead, drawing the screen in `TelephoneTheme` on the whole phone.
3. iOS: in the component's file, under `#if DEBUG`, a `struct <Name>Board: BoardSource` whose `board` is a
   `Board(page:)` of `Sample`s, and on one line `#Preview("<Name>") { <Name>Board() }`. List it in `Catalogue.boards`,
   in the order a person meets it; `tools/catalogue` fails until you do. A feature screen's preview draws one view of
   its own, which its snapshot draws too: under `#if DEBUG`, a `public struct <Screen><State>: View` that builds the
   screen from the core's generated fake, and `#Preview("<State>") { <Screen><State>() }` on one line, listed in
   `ios/Packages/DesignSystem/Catalogue/Pages/Screens.swift#CatalogueScreen.all`. No iOS image is audited until V2-24's audit slice.
4. Record what changed, then run again to verify:
   - Android: `gradle -p android :designsystem:recordRoborazziDebug` (a feature: its module), then
     `mise run test:android-l3`;
   - iOS: `TEST_RUNNER_SNAPSHOT_TESTING_RECORD=failed mise run test:ios-l3`, then `mise run test:ios-l3`.
5. Look at each changed image, list them in the commit body for the art director, and commit them after the change
   that moved them.

## Reference
- Android: `android/build-logic/src/main/kotlin/PreviewSnapshotsConvention.kt`, the scanner's test, whose images are
  each module's, as `android/designsystem/src/test/snapshots`, drawn at the catalogue's `android-sdk`: a bump of it
  fails L3 until Robolectric ships that API, then re-records every image for the art director;
  `android/designsystem/src/main/kotlin/computer/telephone/designsystem/Board.kt#BoardPreviews`, the three variants
  on a Pixel 8's width, each board one image;
  `android/designsystem/src/main/kotlin/computer/telephone/designsystem/Board.kt#ScreenPreviews`, the same on the
  whole Pixel 8, our emulators' phone, each screen one image;
  `android/designsystem/src/testFixtures/kotlin/computer/telephone/designsystem/PreviewTester.kt#PreviewTester`,
  each variant's snapshot and then ATF's audit of it, failing at its Error level (a missing label, a cut target).
- iOS: `ios/Packages/DesignSystem/Catalogue/Tests/BoardSnapshotTests.swift#BoardSnapshotTests`: each sample alone,
  measured in the catalogue app's window, the only place Liquid Glass draws, at `perceptualPrecision` 0.98, named
  `<Board>.<n>-<variant>.png`. A screen's preview, on the whole iPhone 17 window, safe area and all, once the fake
  has filled it, named `<Screen>.<State>-<variant>.png`:
  `ios/Packages/DesignSystem/Catalogue/Tests/ScreenSnapshotTests.swift#ScreenSnapshotTests`. The three variants both
  draw in: `ios/Packages/DesignSystem/Catalogue/Pages/Variant.swift#Variant`; an image no run compares fails
  `ios/Packages/DesignSystem/Catalogue/Tests/Snapshots.swift#expectNoImageLeftOver`. `ios/catalogue.yml` builds the app
  and its test target, swift-snapshot-testing pinned at 1.19.7;
  `ios/Packages/DesignSystem/Sources/DesignSystem/Catalogue/Catalogue.swift#Catalogue` lists the boards.
- `tools/catalogue/catalogue_test.go#TestEveryPreviewIsListedForASnapshot`: each iOS preview a listed board or screen.

## Done when
- `mise run test:android-l3` and `mise run test:ios-l3` pass, the new images committed.
- `mise run check` passes, `tools/catalogue` among its tests.

## Anti-patterns
- A preview of a component outside its board: make the state a sample on the board.
- A sample taller than the window at the largest text: split it; each iOS sample draws alone.
- A lower precision, or a re-record to make a run pass: find what moved, and fix it at its component or token.
- A preview under any annotation but `@BoardPreviews` or `@ScreenPreviews` (`@PreviewLightDark`, its own
  `fontScale`), or an iOS preview that sets its own appearance or text size: it skips a variant.
- An audit finding quieted by a suppression or a lower level, which `PreviewTester` does not take: fix the label or
  target at its component, by that component's recipe. A finding ATF gets wrong is a proposal to the chief architect,
  naming the check and the node.
