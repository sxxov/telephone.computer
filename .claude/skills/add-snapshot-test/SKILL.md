---
name: add-snapshot-test
description: Snapshot a design system component's board or a feature screen (L3) as images in light, dark and the largest text, by Roborazzi on Android, which audits each image's accessibility too (ATF), and swift-snapshot-testing in the catalogue app on iOS, where Xcode's accessibility audit fails any finding on a page but a keep in lint.yml's accessibility. Use when a component or screen is added or its look changes, when an audit fails, and to re-record images for the art director.
---

# Snapshot a component

## Steps
1. Write the component's board on both platforms, sample for sample: each state it takes, on the surface it sits on,
   titled by what it shows. Build each sample from the component's public input: the core's generated types where it
   takes them, never a copy of their fields, and plain values where the component owns no generated type. Settle each
   title before recording: it names the image and swift-format holds its line, so a title changed later costs a
   second record.
2. Android: a `private` preview in the component's file under `@BoardPreviews`, drawing `Board(Page.<Surface>)` of
   `Sample`s. Roborazzi's scanner finds every preview in the module's package, so nothing lists it. A feature
   screen's preview is under `@ScreenPreviews` instead, drawing the screen in `TelephoneTheme` on the whole phone.
3. iOS: in the component's file, under `#if DEBUG`, a `struct <Name>Board: BoardSource` whose `board` is a
   `Board(page:)` of `Sample`s, and on one line `#Preview("<Name>") { <Name>Board() }`. List it in `Catalogue.boards`,
   in the order a person meets it; `tools/lint/catalogue` fails until you do. Samples that extend a type go in
   `<Type>+Sample.swift`, a nested type's named in full, as SwiftLint's `file_name` asks
   (`ios/Packages/DesignSystem/Sources/DesignSystem/Lists/InboxPreview.Message+Sample.swift`). A feature screen's
   preview draws one view of its own, which its snapshot draws too: under `#if DEBUG`, a
   `public struct <Screen><State>: View` that builds the screen from the core's generated fake, and
   `#Preview("<State>") { <Screen><State>() }` on one line, listed in
   `ios/Packages/DesignSystem/Catalogue/Pages/CatalogueScreen.swift#CatalogueScreen.all`.
4. Record what changed, then run again to verify:
   - Android: `gradle -p android :designsystem:recordRoborazziDebug` (a feature: its module), then
     `mise run test:android-l3`;
   - iOS: `TEST_RUNNER_SNAPSHOT_TESTING_RECORD=failed mise run test:ios-l3`, then `mise run test:ios-l3`.
5. iOS audit: `mise run test:ios-l3` audits each listed page, every screenful in each variant, and fails any finding
   (`tools/cmd/accessibility/main.go#judge`): no list holds an old one, and every audit type is judged. Fix it at its
   component. A finding the audit gets wrong is a proposal (see Anti-patterns); only the owner adds its keep to
   lint.yml's `accessibility`. One page:
   `TEST_RUNNER_AUDIT_PAGES=<Page> mise run heavy -- xcodebuild test -project ios/Catalogue.xcodeproj -scheme Catalogue -only-testing:CatalogueAudit -destination <Simulator>`.
6. Look at each changed image, list them in the commit body for the art director, commit them after their change.

## Reference
- Android: `android/build-logic/src/main/kotlin/PreviewSnapshotsConvention.kt`, the scanner's test, images in each
  module's, as `android/designsystem/src/test/snapshots`, at the catalogue's `android-sdk`, which Robolectric gates.
  `android/designsystem/src/main/kotlin/computer/telephone/design/system/Board.kt#BoardPreviews`: the three variants
  on a Pixel 8's width, a board an image; `#ScreenPreviews` in the same file: the whole Pixel 8, a screen an image.
  `android/designsystem/src/testFixtures/kotlin/computer/telephone/harness/previews/PreviewTester.kt#PreviewTester`:
  each variant's snapshot, then ATF's audit of it, failing at its Error level (a missing label, a cut target).
- iOS: `ios/Packages/DesignSystem/Catalogue/Tests/BoardSnapshotTests.swift#BoardSnapshotTests`: each sample alone in
  the app's window, where Liquid Glass draws, at `perceptualPrecision` 0.98, as `<Board>.<n>-<variant>.png`;
  `ios/Packages/DesignSystem/Catalogue/Tests/ScreenSnapshotTests.swift#ScreenSnapshotTests`: a screen on the whole
  iPhone 17 once its fake has filled it, as `<Screen>.<State>-<variant>.png`. The variants:
  `ios/Packages/DesignSystem/Catalogue/Pages/Variant.swift#Variant`; a stray image fails
  `ios/Packages/DesignSystem/Catalogue/Tests/Snapshots.swift#expectNoImageLeftOver`; `ios/catalogue.yml` builds them.
- iOS audit: `ios/Packages/DesignSystem/Catalogue/Audit/AccessibilityAuditTests.swift#AccessibilityAuditTests`, a
  page alone (`ios/Packages/DesignSystem/Catalogue/App/CatalogueApp.swift#BoardPage`) a screenful at a time, in shards
  on clones; `tools/cmd/accessibility/main.go#judge` keys a finding by type and view
  (`tools/lint/catalogue/catalogue.go#ListPages`).
- `tools/lint/catalogue/catalogue_test.go#TestEveryPreviewIsListedForASnapshot`: each iOS preview a listed board or
  screen.

## Done when
- `mise run test:android-l3` and `mise run test:ios-l3` pass, the new images committed.
- `mise run check` passes, `tools/lint/catalogue` among its tests.

## Anti-patterns
- A preview of a component outside its board: make the state a sample on the board.
- A sample taller than the window at the largest text: split it; each iOS sample draws alone.
- A lower precision, or a re-record to pass: find what moved, and fix it at its component or token.
- A preview under any annotation but `@BoardPreviews` or `@ScreenPreviews` (`@PreviewLightDark`, its own
  `fontScale`), or an iOS preview that sets its own appearance or text size: it skips a variant.
- An audit finding quieted by a suppression, a lower level or a narrower audit type: fix the label, target or text at
  its component, by that component's recipe. A finding the audit gets wrong is a proposal to the chief architect,
  naming the check and the element.
