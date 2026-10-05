# Plan 044 — Repeatable iOS Simulator UI validation

Status: **owner-deferred after compilation; no XCTest execution requested**, 2026-10-05, Asia/Kuala_Lumpur. The owner selects practical temporary test-UI simplification in [Plan045](045-practical-engineering-group-picker.md) instead. The compiled standalone test remains an unused local artifact; its earlier driver-authorization question is superseded and does not block the sprint. This plan does not authorize a source send, account reset/relink, source-credential extraction or observer installation.

## Observed issue and approved reference request

The native014 app signs in to the local fake-provider control through the ordinary UI. Its group picker has a bounded React Native `ScrollView`; the owner successfully swipes and selects its paid group. The picker and chat-content ScrollViews are siblings under the root View, rather than nested native scroll containers. CUA wheel scrolling and Page Down leave the list unchanged, while multiple drag attempts act as filter taps. The host accessibility tree exposes Simulator chrome rather than the iOS controls. These attempted automation inputs did not scroll the picker; their failure mechanism is unisolated. The successful hand swipe shows the picker can scroll, so this is not evidence of a general application scrolling defect. Registration of the genuine observed chat also succeeds through Connections. Returning to Chats remounts `MessengerHome` and resets the view choice, exposing the same manual-selection dependency again.

Current `messenger/ios/` is ignored. Its generated project has one application target; the shared scheme references a nonexistent `telephonecomputerTests` target. No tracked Maestro, Detox or XCTest UI harness exists. Do not force-add the native tree, patch the generated scheme, delete filters, rearrange the product drawer for a test, or add test flags/endpoints.

The principal explicitly approved these references and the selected structure: current acceptance-evidence skill and iOS-only validation direction; `MessengerHome.tsx`'s actual nested list/visible labels; repository ignore rules; and Apple's supported installed-app XCTest and native swipe interfaces. The principal selected the senior-recommended standalone tracked UI-test project, using existing labels first. The old Simulator interaction guide is background only; the testID reference describes an unselected later option. A one-line `testID` remains a separately reviewed option only if exact existing targeting proves ambiguous.

## Pickable directions

1. **Recommended: standalone XCTest UI harness.** Add an independently tracked project under `tests/ios-ui/`, target the already installed app by its actual bundle identifier, and first prove the setup on an empty disposable iOS26.5 Simulator. Native `XCUIElement.swipeUp()` and offscreen-element `tap()` provide supported iOS interaction. Keep product code and ignored native projects unchanged.
2. **Defer automation until CUA gestures are corrected.** Retain manual UI handoffs and mark the flow unautomated. This cannot satisfy the owner's new validation direction without later work.

XCTest uses a different UI driver. Before executing it, obtain explicit human authorization for that route under the computer-use policy requiring CUA for UI actions unless the user specifically requests another technology. Implementing and compiling a reviewed harness are independent of that execution gate. A principal architecture review cannot substitute for the human driver authorization.

## Resolved file structure and implementation steps

```text
tests/ios-ui/
  TelephoneUITests.xcodeproj/
    project.pbxproj
    xcshareddata/xcschemes/TelephoneUITests.xcscheme
  TelephoneUITests.swift
docs/plans/044-repeatable-ios-simulator-ui-validation.md
docs/plans/007-current-test-handoff.md
docs/plans/ledger.md
```

1. Add one conventional `com.apple.product-type.bundle.ui-testing` target, using the installed official Xcode/iOS SDK, Swift and XCTest. Give its test runner a distinct bundle identifier (`computer.telephone.uitests`), target iOS26+, and support iOS Simulator only. Its shared test scheme builds only this target. Use isolated dedicated DerivedData with no matching product app in its root Build Products directory: Apple searches there as well as target dependencies and scheme Build targets before falling back to an installed app. Verify the generated scheme and .xctestrun target only the runner and intended installed bundle; installing the runner is expected, while replacing the tested app is not an implicit fallback. It has no app target/dependency, no product Info.plist override, no third-party package, and no source credential or auth secret. Use Xcode's generated test-runner/Info.plist behavior. The tested app is selected by `XCUIApplication(bundleIdentifier: "computer.telephone.messenger")`; absence or failure to launch that installed app is a failed gate, not permission to rebuild/reinstall it automatically.
2. Add one finite disposable fixture. Install the saved normal native014 Release artifact on a newly created empty Simulator through the existing approved deployment path. Pin Xcode26.6 (17F113), an exact newly owned iPhone17Pro UDID on iOS26.5 (23F77), and the normal unset-origin native014 artifact: executable SHA-256 `f5abafb9c393a13bc1e39c974794adc057b29c100e24704a6b8f0419e476fd07`, bundle SHA-256 `062d461c2a85144025c80ddfd8976a4e6134d52d85a14351a1ed33c4a9d71f50`. Do not rebuild the app from current native015. The XCTest case opens the drawer and creates exactly five synthetic local filters through New local filter name and the existing submit controls. If the ordinary software keyboard is shown, its Done action uses the existing input onSubmitEditing/createFilter path; otherwise tap Create. Wait for each exact row and cleared input. Since creation automatically selects the new filter, explicitly select All Chats and verify its label, then reopen the drawer before the scroll test. Locate exactly one inner list by its Paid groups descendant. Assert Automation filter05 exists but is initially not hittable; if the five-filter/device geometry does not overflow, report a fixture-shape gate rather than silently adding rows or claiming scroll proof. Perform at least one and at most three native swipes, assert the target is hittable before tapping so automatic offscreen-tap scrolling cannot hide a failed swipe, then verify the drawer closes and the selected label changes from All Chats to the target. Reopen and verify its exact selected state. Set continueAfterFailure=false; require unique exact matches for every selector instead of firstMatch. No sign-in, source login, source send, account deletion, model/control call, launch argument or hidden state injection is involved. The newly owned disposable Simulator is the only cleanup target.
3. Compile with ordinary `xcodebuild build-for-testing`, ad hoc Simulator signing and a dedicated temporary DerivedData directory. Run `test-without-building` only after the human driver authorization, selecting the exact owned UDID with device cloning/parallel testing and automatic test retries disabled. A later run uses a new empty owned fixture, not duplicate rows or deletion in an unknown state. Keep raw XCTest result bundles/screenshots/logs in ignored scratch or temporary paths; record only content-free outcomes and versions in tracked documentation.
4. **Deferred extension, not approved by this selection:** after the disposable proof passes, resolve and review a retained-account navigation case that attaches to the installed native014 local-origin app, selects the exact synthetic paid-group label and leaves the conversation controls to the existing approved flow. It must not reinstall the app, activate native015, reset the device, sign out a source, modify group assignment, read native credentials, or send a source message. Add app accessibility/test identifiers only after a concrete failed selector and separate approval. Do not claim this case ran until its exact target and result are verified.
5. **Deferred extension, not approved by this selection:** for the later whole-flow fixture, use ordinary UI sign-in/registration/preparation/upload/terminal/common-read/draft-tap, with the owned loopback fake-provider harness and bounded visible-state assertions. Preserve the finite observed-snapshot boundary and disabled Send. No injected native upload packet, ready classification, receipt, terminal ACK or suggestion is accepted as end-to-end evidence. Specify this extension before writing it.

The Swift source fit uses standard XCTest and existing labels. The complete fixture will guard unique matches and ordinary keyboard/creation states before each action:

```swift
import XCTest

final class TelephoneUITests: XCTestCase {
    func testDisposableGroupPickerScrolls() {
        let app = XCUIApplication(bundleIdentifier: "computer.telephone.messenger")
        app.launch()
        continueAfterFailure = false
        let toggles = app.buttons.matching(
            NSPredicate(format: "label BEGINSWITH %@", "Groups ·")
        )
        XCTAssertEqual(toggles.count, 1)
        toggles.element.tap()
        // Create exactly five named filters through ordinary UI; select All Chats,
        // verify its label, then reopen before measuring the changed state.
        let list = app.scrollViews.containing(.staticText, identifier: "Paid groups").element
        XCTAssertTrue(list.waitForExistence(timeout: 5))
        let bottom = list.buttons["Automation filter 05"]
        XCTAssertTrue(bottom.exists)
        XCTAssertFalse(bottom.isHittable)
        var swipes = 0
        for _ in 0..<3 {
            if bottom.isHittable { break }
            list.swipeUp()
            swipes += 1
        }
        XCTAssertGreaterThan(swipes, 0)
        XCTAssertTrue(bottom.isHittable)
        bottom.tap()
        XCTAssertTrue(app.buttons["Groups · Automation filter 05"].exists)
    }
}
```

This approved snippet is not validated selector evidence. Steps4/5 remain deferred: app.launch may terminate/relaunch an existing app, so its disposable setup is not permission to apply it to the retained session. If the standalone UI target cannot launch the installed app, or the existing labels do not identify exactly one inner list, record the actual failure and return a supported narrower proposal through the senior. Do not add an ignored-project patch, test bypass, compatibility flag or alternate input driver silently.

## Evidence boundaries

Compile success proves target configuration only. The empty disposable fixture proves native automated group-list interaction under its exact OS/app/fixture state. It proves no private source account, paid-group authorization, upload, suggestion, retention, real model quality or production behavior. The retained-account case requires its separate exact execution scope; source account preservation needs before/after ordinary UI evidence. Physical iOS, Android, background notification and production infrastructure proofs remain deferred.

The owner's wheel-input question prompted a source/documentation check and Sol review. React Native documents `scrollEnabled=true` by default and `nestedScrollEnabled` as Android-only; the picker is bounded and uses the ordinary iOS scroll path. No same-CUA-input comparison against an ordinary native iOS scroll control has run, so CUA delivery, Simulator forwarding and app input handling remain unisolated. XCTest was selected for repeatable native gesture/element tests, not because a React Native limitation or unsupported wheel route was proved. A native-control comparison is the smallest diagnostic next step; no app patch or XCTest execution follows from this clarification alone.

## Implementation and compile checkpoint — 2026-10-05

The three tracked test files above are implemented within the selected scope. The fixture additionally refuses a nonempty source inventory and a starting inner list containing anything besides All Chats before creating filters. All action selectors require exactly one match; the cleared-input expectation and actual nested-list accessibility remain runtime gates. Sol's final source review finds no remaining concrete blocker.

Both the initial and final `xcodebuild build-for-testing` invocations pass using official Xcode26.6 (17F113), iOS26.5 and isolated `/private/tmp/telephone-plan044-derived`. The final generated `.xctestrun` SHA-256 is `338f9ecbb41cdf4a8a87eb1c3e7fc53713282b34b6f6db9a7267ad23fd0ba000`. It has one `TelephoneUITests` entry, runner bundle `computer.telephone.uitests.xctrunner`, `UseUITargetAppProvidedByTests=true`, no `UITargetAppPath`, no command-line arguments and dependent products consisting only of the runner and its test bundle. Root Build Products contains no app; Debug products contains only `TelephoneUITests-Runner.app`. No tested-app copy phase, application target, app dependency, generated-native edit, testID or provider dependency was added.

The exact newly owned empty fixture is “Telephone UI automation Oct5”, UDID `336545ED-1B00-4D27-AB51-0EC56C21B4A6`, iPhone17Pro on iOS26.5. It remains shut down with no tested app installed at this checkpoint. The first finite XCTest run and its exact disposable cleanup are submitted to the owner for the required explicit driver authorization. No UI test has run, and compilation supplies no swipe/selection evidence. Steps4/5 remain deferred and outside this selection.

Primary references: Apple's [installed-app initializer](https://developer.apple.com/documentation/xcuiautomation/xcuiapplication/init%28bundleidentifier%3A%29), [XCUIElement interaction](https://developer.apple.com/documentation/xcuiautomation/xcuielement), [adding test targets](https://developer.apple.com/documentation/xcode/adding-tests-to-your-xcode-project), [Simulator interaction guide](https://developer.apple.com/library/archive/documentation/IDEs/Conceptual/iOS_Simulator_Guide/InteractingwithiOSandwatchOS/InteractingwithiOSandwatchOS.html), and React Native's [testID documentation](https://reactnative.dev/docs/view#testid). The senior checked these supported directions; the initial target and selector behavior still require the proposed proof.
